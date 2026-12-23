from fastapi import FastAPI, Request

from app.core import clock, settings

KEEP_MS = 10 * 60_000
_ORPHAN_CALLS: dict[str, list[int]] = {}


def _calls_of(request: Request) -> dict[str, list[int]]:
    app = request.scope.get("app")
    if app is None:
        return _ORPHAN_CALLS
    state: FastAPI = app
    if getattr(state.state, "dev_calls", None) is None:
        state.state.dev_calls = {}
    return state.state.dev_calls


def note_dev_request(request: Request, user_id: str) -> None:
    if not settings.dev_tools_enabled():
        return
    now = clock.ms(clock.now())
    calls = _calls_of(request)
    calls[user_id] = [at for at in calls.get(user_id, []) if now - at < KEEP_MS] + [now]


def count_dev_requests(request: Request, user_id: str, seconds: int) -> int:
    since = clock.ms(clock.now()) - seconds * 1000
    return sum(1 for at in _calls_of(request).get(user_id, []) if at >= since)
