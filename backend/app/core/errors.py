from collections.abc import Mapping
from typing import Any, Literal

import psycopg

from app.shared.wording import ERROR_REASONS

type ErrorCode = Literal[
    "bad_request", "unauthorized", "forbidden", "not_found", "conflict", "payment_required", "rate_limited", "unavailable", "invalid_input"
]

STATUS: dict[str, int] = {
    "bad_request": 400,
    "unauthorized": 401,
    "forbidden": 403,
    "not_found": 404,
    "conflict": 409,
    "payment_required": 402,
    "rate_limited": 429,
    "unavailable": 503,
    "invalid_input": 422,
}


class AppError(Exception):
    def __init__(self, code: ErrorCode, message: str, details: Mapping[str, Any] | None = None):
        super().__init__(message)
        self.code: ErrorCode = code
        self.message = message
        self.details = dict(details) if details is not None else None
        self.status = STATUS[code]

    @property
    def reason(self) -> str | None:
        return self.details.get("reason") if self.details else None

    def body(self) -> dict[str, Any]:
        error: dict[str, Any] = {"code": self.code, "message": self.message}
        if self.details is not None:
            error["details"] = self.details
        return {"error": error}


class fail:
    @staticmethod
    def bad_request(message: str, details: Mapping[str, Any] | None = None) -> AppError:
        return AppError("bad_request", message, details)

    @staticmethod
    def unauthorized(message: str = "Please sign in.", details: Mapping[str, Any] | None = None) -> AppError:
        return AppError("unauthorized", message, details)

    @staticmethod
    def forbidden(message: str = "You don't have access to that.", details: Mapping[str, Any] | None = None) -> AppError:
        return AppError("forbidden", message, details)

    @staticmethod
    def not_found(what: str) -> AppError:
        return AppError("not_found", f"{what} not found.")

    @staticmethod
    def conflict(message: str, details: Mapping[str, Any] | None = None) -> AppError:
        return AppError("conflict", message, details)

    @staticmethod
    def payment_required(message: str, details: Mapping[str, Any] | None = None) -> AppError:
        return AppError("payment_required", message, details)

    @staticmethod
    def rate_limited(details: Mapping[str, Any] | None = None, message: str | None = None) -> AppError:
        reason = details.get("reason") if details else None
        known = ERROR_REASONS.get(reason) if isinstance(reason, str) else None
        return AppError("rate_limited", message or known or "Too many requests. Try again shortly.", details)

    @staticmethod
    def unavailable(message: str, details: Mapping[str, Any] | None = None) -> AppError:
        return AppError("unavailable", message, details)


def pg_code(error: BaseException) -> str | None:
    if not isinstance(error, psycopg.Error):
        return None
    return getattr(error, "sqlstate", None)


def pg_constraint(error: BaseException) -> str | None:
    if not isinstance(error, psycopg.Error):
        return None
    diag = getattr(error, "diag", None)
    return diag.constraint_name if diag is not None else None


def is_unique_violation(error: BaseException, constraint: str | None = None) -> bool:
    return pg_code(error) == "23505" and (not constraint or pg_constraint(error) == constraint)
