import re
from http import HTTPStatus
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, ValidationError
from pydantic_core import ErrorDetails as CoreErrorDetails
from starlette.exceptions import HTTPException

from app.api.http import INTERNAL, error_reply, reply, request_id
from app.core.errors import AppError
from app.core.fields import Refusal
from app.shared.wording import ERROR_REASONS

KNOWN = {
    "missing": "Required",
    "string_too_short": "Use at least {min_length} characters.",
    "string_too_long": "Use at most {max_length} characters.",
    "too_short": "Send at least {min_length}.",
    "too_long": "Send at most {max_length}.",
    "greater_than_equal": "The least is {ge}.",
    "less_than_equal": "The most is {le}.",
    "extra_forbidden": "This field doesn’t exist.",
    "json_invalid": "Request body must be JSON.",
}


class WrongField(BaseModel):
    path: str
    message: str


class ErrorDetails(BaseModel):
    model_config = ConfigDict(extra="allow")
    reason: str | None = None
    fields: list[WrongField] | None = None


class Problem(BaseModel):
    code: str
    message: str
    details: ErrorDetails | None = None


class ErrorAnswer(BaseModel):
    error: Problem


ERRORS: dict[int | str, dict[str, Any]] = {
    status: {"model": ErrorAnswer, "description": HTTPStatus(status).phrase} for status in (401, 403, 404, 409, 422, 429)
}


def _refusal(wrong: CoreErrorDetails) -> Refusal:
    given = wrong.get("ctx") or {}
    if isinstance(given.get("error"), Refusal):
        return given["error"]
    if wrong["type"] == "string_too_short" and given.get("min_length") == 1:
        return Refusal("Required")
    if wrong["type"] in ("model_type", "model_attributes_type"):
        return Refusal(ERROR_REASONS["body_not_json"])
    return Refusal(KNOWN.get(wrong["type"], ERROR_REASONS["invalid_input"]).format_map(given))


_INTERNAL_PART = re.compile(r"^(bool|int|str|float|list|dict|none|.*\[.*|constrained-.*|function-.*|literal.*|nullable.*|optional.*)$")


def _path(wrong: CoreErrorDetails, place: int) -> str:
    if wrong["type"] in ("json_invalid", "model_type", "model_attributes_type"):
        return ""
    parts = [str(part) for part in wrong["loc"][place:]]
    kept = [parts[0], *(part for part in parts[1:] if not _INTERNAL_PART.match(part))] if parts else []
    return ".".join(kept)


def wrong_input(error: RequestValidationError | ValidationError) -> AppError:
    place = 1 if isinstance(error, RequestValidationError) else 0
    refused = [(_path(wrong, place), _refusal(wrong)) for wrong in error.errors()]
    path, first = next(((path, refusal) for path, refusal in refused if refusal.reason), refused[0])
    fields = [{"path": path, "message": refusal.message} for path, refusal in refused]
    details = {**first.details, **({"reason": first.reason} if first.reason else {}), "field": path, "fields": fields}
    return AppError("invalid_input", first.message, details)


def _finish(request: Request, response: Response) -> Response:
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Request-Id"] = request_id(request)
    return response


async def on_failure(request: Request, error: Exception) -> Response:
    response = error_reply(error, request_id(request), "request.failed", getattr(request.state, "failure", INTERNAL))
    if response.status_code == HTTPStatus.UNAUTHORIZED:
        response.headers["WWW-Authenticate"] = "Bearer"
    wait = (error.details or {}).get("retryAfterSeconds") if isinstance(error, AppError) else None
    if wait or response.status_code == HTTPStatus.TOO_MANY_REQUESTS:
        response.headers["Retry-After"] = str(wait or 60)
    return _finish(request, response)


async def on_wrong_input(request: Request, error: RequestValidationError) -> Response:
    return await on_failure(request, wrong_input(error))


async def on_wrong_address(request: Request, error: HTTPException) -> Response:
    status = HTTPStatus(error.status_code)
    response = reply({"error": {"code": status.name.lower(), "message": f"{status.phrase}."}}, status, dict(error.headers or {}))
    return _finish(request, response)


def handle_errors(app: FastAPI) -> None:
    app.add_exception_handler(AppError, on_failure)
    app.add_exception_handler(Exception, on_failure)
    app.add_exception_handler(RequestValidationError, on_wrong_input)  # type: ignore[arg-type]
    app.add_exception_handler(HTTPException, on_wrong_address)  # type: ignore[arg-type]
