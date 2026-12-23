from starlette.requests import Request

from app.api.caller import Caller, caller


async def _inside_request() -> Request:
    who = Caller()
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/v1/assistant",
        "headers": [],
        "state": {"inside": who},
    }
    return Request(scope)


async def test_inside_caller_sets_state_caller() -> None:
    request = await _inside_request()
    who = await caller(request)
    assert request.state.caller is who
