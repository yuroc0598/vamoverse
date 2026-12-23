import json
import time
from collections.abc import Callable, Coroutine
from typing import Any

from fastapi import Request, Response
from fastapi.exceptions import RequestValidationError, ResponseValidationError
from fastapi.routing import APIRoute
from pydantic.alias_generators import to_camel

from app.api.caller import Caller
from app.api.errors import wrong_input
from app.api.http import reply, request_id
from app.api.once import Repeated, settle_claim
from app.api.trace import activity_trace, after_activity
from app.api.web_session import is_browser
from app.core import background, settings
from app.core.activity.events import event_of
from app.core.activity.record import record_request
from app.core.db import db
from app.core.log import logger
from app.domains.notifications.service.dispatcher import deliver_pending


def operation_name(route: APIRoute) -> str:
    return to_camel(route.name)


ONLY_READS = {"x-only-reads": True}


def _query_value(value: str) -> Any:
    try:
        return json.loads(value)
    except ValueError:
        return value


async def _given(request: Request) -> dict[str, Any]:
    body = await request.body()
    try:
        sent = json.loads(body) if body else {}
    except ValueError:
        sent = {}
    query = {key: _query_value(value) for key, value in request.query_params.items()}
    return {**query, **(sent if isinstance(sent, dict) else {}), **request.path_params}


async def _event(request: Request, response: Response) -> dict[str, Any] | None:
    declared = getattr(request.state, "event", None)
    return event_of(declared, await _given(request), json.loads(bytes(response.body) or b"null")) if declared else None


class ApiRoute(APIRoute):
    quiet = False

    def _record(self, request: Request, started: float, *, error: Exception | None = None, event: dict[str, Any] | None = None) -> None:
        who = getattr(request.state, "caller", None) or Caller(
            client="web" if is_browser(request) else "app", request_id=request_id(request), **activity_trace(request)
        )
        record_request(f"v1.{operation_name(self)}", who, (time.perf_counter() - started) * 1000, error=error, event=event)

    def _undeclared(self, error: ResponseValidationError) -> Response:
        if not settings.is_production():
            raise error
        wrong = [{"at": ".".join(str(part) for part in found["loc"]), "type": found["type"]} for found in error.errors()[:5]]
        logger.error("api.answer_not_as_declared", {"operation": operation_name(self), "wrong": wrong})
        return reply(error.body, self.status_code or 200)

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        declared = super().get_route_handler()

        async def answer(request: Request) -> Response:
            try:
                return await declared(request)
            except ResponseValidationError as error:
                return self._undeclared(error)

        async def run(request: Request) -> Response:
            started = time.perf_counter()
            if not self.quiet:
                after_activity()
            try:
                response = await answer(request)
            except Repeated as repeated:
                response = repeated.response
            except Exception as error:
                known = wrong_input(error) if isinstance(error, RequestValidationError) else error
                await settle_claim(request, error=known)
                if not self.quiet:
                    self._record(request, started, error=known)
                raise
            else:
                await settle_claim(request, response=response)
                if request.method != "GET":
                    background.after("deliver", deliver_pending(db))
                if not self.quiet:
                    self._record(request, started, event=await _event(request, response))
            response.headers["Cache-Control"] = "no-store"
            response.headers["X-Request-Id"] = request_id(request)
            return response

        return run


class QuietRoute(ApiRoute):
    quiet = True
