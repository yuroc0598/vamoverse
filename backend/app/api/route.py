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
from app.api.http import INTERNAL, reply, request_id
from app.api.once import Repeated, settle_claim
from app.api.trace import activity_trace, after_activity
from app.api.web_session import is_browser
from app.core import background
from app.core.activity.events import event_of
from app.core.activity.record import record_request, safely_forget
from app.core.db import db
from app.core.errors import AppError
from app.core.log import logger
from app.domains.calendar_sync.service import sync as calendar_sync
from app.domains.notifications.service.dispatcher import deliver_pending


def operation_name(route: APIRoute) -> str:
    return to_camel(route.name)


ONLY_READS = {"x-only-reads": True}


def _query_value(values: list[str]) -> Any:
    found = []
    for value in values:
        try:
            found.append(json.loads(value))
        except ValueError:
            found.append(value)
    return found if len(found) > 1 else found[0]


async def _given(request: Request) -> dict[str, Any]:
    body = await request.body()
    try:
        sent = json.loads(body) if body else {}
    except ValueError:
        sent = {}
    query = {key: _query_value(request.query_params.getlist(key)) for key in request.query_params}
    return {**query, **(sent if isinstance(sent, dict) else {}), **request.path_params}


async def _event(request: Request, response: Response) -> dict[str, Any] | None:
    declared = getattr(request.state, "event", None)
    return event_of(declared, await _given(request), json.loads(bytes(response.body) or b"null")) if declared else None


class ApiRoute(APIRoute):
    quiet = False
    failure: str | None = None

    def _starts_delivery(self, request: Request) -> bool:
        only_reads = request.method == "GET" or self.openapi_extra == ONLY_READS
        return not only_reads and not getattr(request.state, "queues_nothing", False)

    def _record(self, request: Request, started: float, *, error: Exception | None = None, event: dict[str, Any] | None = None) -> None:
        who = getattr(request.state, "caller", None) or Caller(
            client="web" if is_browser(request) else "app", request_id=request_id(request), **activity_trace(request)
        )
        record_request(f"v1.{operation_name(self)}", who, (time.perf_counter() - started) * 1000, error=error, event=event)

    def _undeclared(self, error: ResponseValidationError) -> Exception:
        wrong = [f"{'.'.join(str(part) for part in found['loc'][1:])} {found['type']}" for found in error.errors()[:5]]
        return RuntimeError(f"{operation_name(self)} did not answer as declared: {', '.join(wrong)}")

    def _fail_quietly(self, request: Request) -> Response:
        if self.failure:
            logger.error(self.failure)
        response = reply(getattr(request.state, "failure", INTERNAL), 500)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Request-Id"] = request_id(request)
        return response

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        declared = super().get_route_handler()

        async def answer(request: Request) -> Response:
            try:
                return await declared(request)
            except ResponseValidationError as error:
                raise self._undeclared(error) from None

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
                elif not isinstance(known, AppError):
                    return self._fail_quietly(request)
                raise
            else:
                await settle_claim(request, response=response)
                calendar_sync.after_answer(request, response)
                if self._starts_delivery(request):
                    background.after("deliver", deliver_pending(db))
                if not self.quiet:
                    self._record(request, started, event=await _event(request, response))
                if leaving := getattr(request.state, "leaving", None):
                    await safely_forget(db, leaving)
            response.headers["Cache-Control"] = "no-store"
            response.headers["X-Request-Id"] = request_id(request)
            return response

        return run


class QuietRoute(ApiRoute):
    quiet = True


class CalendarFeedRoute(QuietRoute):
    failure = "calendar.provider_feed_command_failed"
