import asyncio
from uuid import uuid4

import httpx
import pytest

from app.core import db, settings
from app.domains.coaches.service import courts
from app.openapi import document
from tests import world
from tests.api.people import on_the_phone, on_the_website, refusal

COURTS = "/v1/coach/courts"


async def test_a_repeated_request_is_answered_and_not_done_again(api: httpx.AsyncClient) -> None:
    coach = {**await on_the_phone(await world.coach()), "Idempotency-Key": "first-wish"}
    first = await api.post(COURTS, headers=coach, json={"name": "Center"})
    again = await api.post(COURTS, headers=coach, json={"name": "Center"})
    assert (again.status_code, again.json()) == (201, first.json())
    assert again.headers["idempotency-replayed"] == "true"
    assert len((await api.get(COURTS, headers=coach)).json()["items"]) == 1
    assert refusal(await api.post(COURTS, headers=coach, json={"name": "Hill"})) == (409, "conflict", "key_reused")


async def test_a_refused_request_may_be_sent_again(api: httpx.AsyncClient) -> None:
    coach = {**await on_the_phone(await world.coach()), "Idempotency-Key": "first-wish"}
    assert (await api.post(COURTS, headers=coach, json={"name": ""})).status_code == 422
    assert (await api.post(COURTS, headers=coach, json={"name": "Center"})).status_code == 201


async def test_two_at_the_same_moment_do_it_once(api: httpx.AsyncClient) -> None:
    coach = {**await on_the_phone(await world.coach()), "Idempotency-Key": "first-wish"}
    answers = await asyncio.gather(*(api.post(COURTS, headers=coach, json={"name": "Center"}) for _ in range(4)))
    assert {answer.status_code for answer in answers} <= {201, 409}
    assert len((await api.get(COURTS, headers=coach)).json()["items"]) == 1


async def test_nobody_knows_how_a_broken_request_ended(api: httpx.AsyncClient) -> None:
    person = await world.coach()
    coach = {**await on_the_phone(person), "Idempotency-Key": "first-wish"}
    await api.post(COURTS, headers=coach, json={"name": "Center"})
    await db.db.query("UPDATE api_requests SET status = NULL, answer = NULL, created_at = now() - interval '1 hour' WHERE user_id = $1", [person["userId"]])
    assert refusal(await api.post(COURTS, headers=coach, json={"name": "Center"})) == (409, "conflict", "outcome_unknown")


async def test_a_crash_is_not_repeated(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def crash(*_: object) -> None:
        raise RuntimeError("the database went away")

    coach = {**await on_the_phone(await world.coach()), "Idempotency-Key": "first-wish"}
    monkeypatch.setattr(courts, "add_court", crash)
    assert (await api.post(COURTS, headers=coach, json={"name": "Center"})).status_code == 500
    monkeypatch.undo()
    assert refusal(await api.post(COURTS, headers=coach, json={"name": "Center"})) == (409, "conflict", "outcome_unknown")


async def test_an_answer_that_was_declared_wrong_still_arrives(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def renamed(*_: object, **__: object) -> list[dict[str, str]]:
        return [{"title": "Center"}]

    coach = await on_the_phone(await world.coach())
    monkeypatch.setattr(courts, "list_courts", renamed)
    assert (await api.get(COURTS, headers=coach)).status_code == 500
    monkeypatch.setattr(settings, "is_production", lambda: True)
    answer = await api.get(COURTS, headers=coach)
    assert (answer.status_code, answer.json()) == (200, {"items": [{"title": "Center"}]})


async def test_a_long_list_comes_in_pages(api: httpx.AsyncClient) -> None:
    teacher, person = await world.coach(), await world.player()
    player = await on_the_phone(person)
    for day in range(5):
        group = await world.lesson(teacher, startDate=world.in_days(day + 2))
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
        made = await api.post("/v1/bookings", headers={**player, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"]})
        assert made.status_code == 201, made.text[:200]
    everything = [row["id"] for row in (await api.get("/v1/bookings", headers=player)).json()["items"]]
    assert len(everything) == 5
    seen, cursor = [], None
    while cursor or not seen:
        page = (await api.get("/v1/bookings", headers=player, params={"limit": 2, **({"cursor": cursor} if cursor else {})})).json()
        seen, cursor = [*seen, *(row["id"] for row in page["items"])], page["nextCursor"]
    assert seen == everything
    first = (await api.get("/v1/bookings", headers=player, params={"limit": 2})).json()["nextCursor"]
    other_list = await api.get("/v1/bookings", headers=player, params={"limit": 2, "cursor": first, "scope": "past"})
    assert refusal(other_list) == (422, "invalid_input", "invalid_cursor")


async def test_the_website_and_other_sites(api: httpx.AsyncClient) -> None:
    coach = {**await on_the_website(await world.coach()), "Idempotency-Key": "first-wish"}
    court = (await api.post(COURTS, headers=coach, json={"name": "Center"})).json()
    assert (await api.delete(f"{COURTS}/{court['id']}", headers=coach)).status_code == 204
    assert (await api.post(COURTS, headers={**coach, "origin": "https://elsewhere.example"}, json={"name": "Hill"})).status_code == 403


async def test_every_answer_can_be_found_again_and_is_not_stored(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    for answer in (await api.get(COURTS, headers=coach), await api.get(COURTS), await api.get("/v1/nothing"), await api.put(COURTS, headers=coach)):
        assert answer.headers["x-request-id"]
        assert answer.headers["cache-control"] == "no-store"
        assert answer.is_success or answer.json()["error"]["message"]


async def test_too_many_requests_say_when_to_come_back(api: httpx.AsyncClient) -> None:
    person = await world.coach()
    coach = await on_the_phone(person)
    await db.db.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 500)", [f"cmd:{person['userId']}"])
    answer = await api.get(COURTS, headers=coach)
    assert (refusal(answer)[:2], answer.headers["retry-after"]) == ((429, "rate_limited"), "60")


def test_the_description_is_complete() -> None:
    described = document()
    operations = [operation for item in described["paths"].values() for operation in item.values()]
    assert len({operation["operationId"] for operation in operations}) == len(operations)
    asked = {path: operation.get("security") for path, item in described["paths"].items() for operation in item.values()}
    for path, security in asked.items():
        if path.startswith("/v1/auth/"):
            continue
        assert isinstance(security, list) and len(security) == 2, path
        assert set(security[0]) == {"app"} and set(security[1]) == {"website"} and security[0]["app"] == security[1]["website"], path
    for operation in operations:
        assert {"401", "403", "404", "409", "422", "429"} <= set(operation["responses"])
        assert operation["summary"]
    assert not [name for name in described["components"]["schemas"] if "__" in name]
