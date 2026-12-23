import httpx
from starlette.requests import Request

from app.api.route import _given
from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal

COURTS = "/v1/coach/courts"


async def _coach() -> dict[str, str]:
    return {**await on_the_phone(await world.coach()), "Idempotency-Key": "review-key"}


async def test_a_body_that_is_not_json_says_so(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    for content, content_type in [
        ("name=Center", "text/plain"),
        ("{oops", "application/octet-stream"),
        ("5", "application/json"),
        ('"Center"', "application/json"),
        ("[1, 2]", "application/json"),
        ("null", "application/json"),
    ]:
        answer = await api.post(COURTS, headers={**coach, "content-type": content_type}, content=content)
        assert (answer.status_code, answer.json()["error"]["message"]) == (422, "Request body must be JSON.")
        assert answer.json()["error"]["details"]["field"] == ""


async def test_broken_json_says_so_without_a_path(api: httpx.AsyncClient) -> None:
    answer = await api.post(COURTS, headers={**await _coach(), "content-type": "application/json"}, content="{oops")
    assert (answer.status_code, answer.json()["error"]["message"]) == (422, "Request body must be JSON.")
    assert answer.json()["error"]["details"]["field"] == ""


async def test_error_paths_name_the_field(api: httpx.AsyncClient) -> None:
    player = await on_the_phone(await world.player())
    refused = await api.post("/v1/bookings", headers={**player, "Idempotency-Key": "review-paths"}, json={"sessionId": "ses_1", "playerIds": "ply_1"})
    assert refused.status_code == 422
    assert sorted({field["path"] for field in refused.json()["error"]["details"]["fields"]}) == ["playerIds"]
    bad_method = await api.post("/v1/bookings", headers={**player, "Idempotency-Key": "review-paths-2"}, json={"sessionId": "ses_1", "method": "pigeon"})
    assert sorted({field["path"] for field in bad_method.json()["error"]["details"]["fields"]}) == ["method"]


async def test_an_unknown_outcome_says_when_to_check_again(api: httpx.AsyncClient) -> None:
    person = await world.coach()
    coach = {**await on_the_phone(person), "Idempotency-Key": "review-unknown"}
    await api.post(COURTS, headers=coach, json={"name": "Center"})
    await db.db.query("UPDATE api_requests SET status = NULL, answer = NULL, created_at = now() - interval '1 hour' WHERE user_id = $1", [person["userId"]])
    answer = await api.post(COURTS, headers=coach, json={"name": "Center"})
    assert refusal(answer) == (409, "conflict", "outcome_unknown")
    assert answer.headers["retry-after"] == "30"


async def test_activity_reading_ignores_a_broken_body() -> None:
    async def receive() -> dict:
        return {"type": "http.request", "body": b"{oops", "more_body": False}

    request = Request({"type": "http", "method": "DELETE", "query_string": b"", "path_params": {"courtId": "crt_1"}}, receive)
    assert await _given(request) == {"courtId": "crt_1"}
