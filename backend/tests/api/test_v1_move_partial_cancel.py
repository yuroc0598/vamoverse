from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

import httpx

from app.core import clock, db
from tests import world
from tests.api.people import on_the_phone, refusal


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _coach() -> dict:
    teacher = await world.coach("Alex Mover")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _series(api: httpx.AsyncClient, coach: dict[str, str], kind: str = "private", capacity: int = 1) -> list[str]:
    made = await api.post(
        "/v1/coach/offerings",
        headers=_new(coach),
        json={
            "kind": kind,
            "title": "Monday Lessons",
            "audience": "all",
            "capacity": capacity,
            "priceCents": 0,
            "startDate": (clock.business_now() + timedelta(days=3)).date().isoformat(),
            "repeatWeekdays": [0],
            "startTime": "17:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert made.is_success, made.text[:400]
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [made.json()["offering"]["id"]])
    return [row["id"] for row in rows]


async def _book(api: httpx.AsyncClient, phone: dict[str, str], session_id: str, player_id: str | None = None) -> str:
    body: dict = {"sessionId": session_id}
    if player_id is not None:
        body["playerIds"] = [player_id]
    made = await api.post("/v1/bookings", headers=_new(phone), json=body)
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]["id"]


async def _ask(
    api: httpx.AsyncClient, coach: dict[str, str], session_id: str, start_time: str = "18:00", kind: str = "one_on_one", **more: str
) -> tuple[str, dict]:
    wish = {"sessionId": session_id, "startTime": start_time, "scope": "from_then_on"}
    look = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    assert look.status_code == 200, look.text[:400]
    body: dict = {"wish": wish, "version": look.json()["version"], "reasonKey": "court_availability", **more}
    if kind != "class":
        body.setdefault("ifDeclined", "keep")
    asked = await api.post("/v1/coach/move-requests", headers=_new(coach), json=body)
    assert asked.status_code == 201, asked.text[:400]
    card = asked.json()["card"]
    return card["changeId"], card


async def _card(api: httpx.AsyncClient, phone: dict[str, str], change_id: str) -> dict:
    seen = await api.get(f"/v1/move-requests/{change_id}", headers=phone)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def _cancel_session(api: httpx.AsyncClient, coach: dict[str, str], session_id: str) -> None:
    preview = await api.get(f"/v1/coach/sessions/{session_id}/cancel-preview", headers=coach)
    assert preview.status_code == 200, preview.text[:300]
    done = await api.post(
        f"/v1/coach/sessions/{session_id}/cancel",
        headers=_new(coach),
        json={"version": preview.json()["version"], "reasonKey": "court_availability"},
    )
    assert done.status_code == 200, done.text[:400]


async def _thread_open(api: httpx.AsyncClient, phone: dict[str, str]) -> list[dict]:
    seen = await api.get("/v1/todo/thread", headers=phone)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["open"]


async def _booked_hours(session_ids: list[str]) -> set[int]:
    rows = await db.db.query(
        "SELECT DISTINCT extract(hour FROM starts_at AT TIME ZONE 'America/Los_Angeles')::int AS h FROM sessions WHERE id = ANY($1)",
        [session_ids],
    )
    return {row["h"] for row in rows}


async def test_one_cancelled_date_keeps_change_open(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    coach = await on_the_phone(teacher)
    payer = await world.player("Maya Moved")
    phone = await on_the_phone(payer)
    days = await _series(api, coach)
    for day in days[:4]:
        await _book(api, phone, day)
    change_id, asked = await _ask(api, coach, days[0])
    before = await _card(api, phone, change_id)
    n = len(before["dates"])
    assert n == 4
    await _cancel_session(api, coach, days[1])
    card = await _card(api, phone, change_id)
    assert card["state"] == "open"
    assert len(card["dates"]) == n - 1
    assert card["answerBy"] == asked["answerBy"]
    assert card["version"] != before["version"]
    [row] = await db.db.query("SELECT state FROM move_dates WHERE change_id = $1 AND session_id = $2", [change_id, days[1]])
    assert row["state"] == "cancelled"
    items = [i for i in await _thread_open(api, phone) if i.get("change", {}).get("changeId") == change_id]
    assert len(items) == 1
    assert f"Review {n - 1} dates" in [a["label"] for a in items[0]["actions"]]


async def test_last_cancelled_date_ends_change(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    coach = await on_the_phone(teacher)
    payer = await world.player("Maya Last")
    phone = await on_the_phone(payer)
    days = await _series(api, coach)
    for day in days[:2]:
        await _book(api, phone, day)
    change_id, asked = await _ask(api, coach, days[0])
    for day in [d["sessionId"] for d in asked["dates"]]:
        await _cancel_session(api, coach, day)
    card = await _card(api, phone, change_id)
    assert (card["state"], card["endReason"]) == ("ended", "cancelled")
    assert change_id not in [i.get("change", {}).get("changeId") for i in await _thread_open(api, phone)]


async def test_class_partial_cancel_and_player_cancel(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    coach = await on_the_phone(teacher)
    first = await world.player("Dave Kim")
    second = await world.player("Second Sam")
    dave, sam = await on_the_phone(first), await on_the_phone(second)
    days = await _series(api, coach, kind="group", capacity=8)
    first_kid = await world.junior(first, "Noah Kim", 2014)
    second_kid = await world.junior(second, "Leo Sam", 2014)
    for day in days[:3]:
        await _book(api, dave, day, first_kid["id"])
        second_booking = await _book(api, sam, day, second_kid["id"])
    change_id, _ = await _ask(api, coach, days[0], kind="class")
    before = await _card(api, dave, change_id)
    n = len(before["dates"])
    assert n == 3
    await _cancel_session(api, coach, days[1])
    card = await _card(api, dave, change_id)
    assert card["state"] == "open" and len(card["dates"]) == n - 1
    out = await api.post(f"/v1/bookings/{second_booking}/cancel", headers=_new(sam), json={})
    assert out.status_code == 200, out.text[:300]
    card = await _card(api, dave, change_id)
    assert card["state"] == "open"
    seen = await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach)
    assert seen.status_code == 200, seen.text[:200]
    players = {p["playerId"] for p in seen.json()["players"]}
    assert first_kid["id"] in players and second_kid["id"] in players


async def test_accept_moves_only_open_dates(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    coach = await on_the_phone(teacher)
    payer = await world.player("Maya Yes")
    phone = await on_the_phone(payer)
    days = await _series(api, coach)
    for day in days[:3]:
        await _book(api, phone, day)
    change_id, asked = await _ask(api, coach, days[0])
    await _cancel_session(api, coach, days[1])
    stale = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=_new(phone),
        json={"version": asked["version"], "answers": [{"playerId": payer["playerId"], "choice": "yes"}]},
    )
    assert refusal(stale)[0] == 409
    card = await _card(api, phone, change_id)
    said = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=_new(phone),
        json={"version": card["version"], "answers": [{"playerId": payer["playerId"], "choice": "yes"}]},
    )
    assert said.status_code == 200, said.text[:400]
    open_ids = [d["sessionId"] for d in card["dates"]]
    assert days[1] not in open_ids
    assert await _booked_hours(open_ids) == {18}
    [gone] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [days[1]])
    assert gone["status"] == "cancelled"


async def test_decline_cancel_hits_only_open_dates(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    coach = await on_the_phone(teacher)
    payer = await world.player("Maya No")
    phone = await on_the_phone(payer)
    days = await _series(api, coach)
    for day in days[:3]:
        await _book(api, phone, day)
    change_id, _ = await _ask(api, coach, days[0], ifDeclined="cancel")
    await _cancel_session(api, coach, days[1])
    card = await _card(api, phone, change_id)
    said = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=_new(phone),
        json={"version": card["version"], "answers": [{"playerId": payer["playerId"], "choice": "no"}]},
    )
    assert said.status_code == 200, said.text[:400]
    rows = await db.db.query("SELECT session_id AS id, status FROM bookings WHERE session_id = ANY($1) ORDER BY session_id", [days[:3]])
    by_session = {r["id"]: r["status"] for r in rows}
    assert by_session[days[1]] == "cancelled"
    assert by_session[days[0]] == "cancelled" and by_session[days[2]] == "cancelled"


async def test_first_date_cancelled_keeps_deadline(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    coach = await on_the_phone(teacher)
    payer = await world.player("Maya First")
    phone = await on_the_phone(payer)
    days = await _series(api, coach)
    for day in days[:3]:
        await _book(api, phone, day)
    change_id, asked = await _ask(api, coach, days[0])
    before = await _card(api, phone, change_id)
    await _cancel_session(api, coach, days[0])
    card = await _card(api, phone, change_id)
    assert card["state"] == "open"
    assert card["answerBy"] == asked["answerBy"]
    assert len(card["dates"]) == len(before["dates"]) - 1
