import asyncio
from collections.abc import Coroutine
from contextvars import ContextVar
from typing import Any

from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.log import logger

type Work = Coroutine[Any, Any, None]

_running: set[asyncio.Task[None]] = set()
_later: ContextVar[list[Work] | None] = ContextVar("later", default=None)


async def _guard(name: str, work: Coroutine[Any, Any, Any]) -> None:
    try:
        await work
    except Exception as error:
        logger.error("background.failed", {"name": name, "error": error})


def after(name: str, work: Coroutine[Any, Any, Any]) -> None:
    guarded, later = _guard(name, work), _later.get()
    if later is not None:
        later.append(guarded)
        return
    task = asyncio.get_running_loop().create_task(guarded)
    _running.add(task)
    task.add_done_callback(_running.discard)


async def settle() -> None:
    while _running:
        await asyncio.gather(*list(_running), return_exceptions=True)


class AfterResponse:
    def __init__(self, app: ASGIApp):
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        later: list[Work] = []
        token = _later.set(later if scope["type"] == "http" else None)
        try:
            await self._app(scope, receive, send)
        finally:
            _later.reset(token)
            await asyncio.gather(*later)
