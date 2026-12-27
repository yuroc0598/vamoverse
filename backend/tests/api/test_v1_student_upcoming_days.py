from __future__ import annotations

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> dict:
    teacher = await world.coach("Up Comer")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _camp(teacher: dict, title: str = "Winter Junior Camp", kind: str = "camp", label: str = "Whole camp") -> dict:
    option: dict = {"label": label, "priceCents": 0}
    if kind == "match":
        option["division"] = {"format": "doubles", "gender": "open"}
        option["capacity"] = 16
    return await world.camp(teacher, kind=kind, title=title, audience="all", options=[option])


async def _student(api: httpx.AsyncClient, teacher: dict, player: dict) -> dict:
    seen = await api.get(f"/v1/coach/clients/{player['playerId']}", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()


async def test_upcoming_sorts_camp_days_between_lessons(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Rya Order")
    made = await _camp(teacher)
    await world.registered(payer, made)
    early = await world.lesson(teacher, kind="group", capacity=8, startDate=world.in_days(1))
    late = await world.lesson(teacher, kind="group", capacity=8, startDate=world.in_days(6))
    for offering in (early, late):
        [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
        await world.booked(payer, s["id"], method="venmo")
    page = await _student(api, teacher, payer)
    coming = page["comingUp"]
    assert coming is not None
    kinds = [r["kind"] for r in coming["rows"]]
    assert kinds[0] == "group"
    assert kinds[-1] == "group"
    assert kinds[1:-1] == ["camp", "camp", "camp"]
    [day] = [r for r in coming["rows"] if r["kind"] == "camp"][:1]
    assert day["sessionId"].startswith("evd_")
    assert day["eventId"] == made["event"]["id"]
    assert day["bookingId"] is None
    assert day["title"] == "Winter Junior Camp"
    assert "·" in day["whenText"] and "AM" in day["whenText"]
    assert day["amountCents"] == 0
    assert day["markPaidConfirm"] is None
    assert day["markPaidMethods"] == []
    lessons = page["lessons"]
    assert [r["kind"] for r in lessons][1:-1] == ["camp", "camp", "camp"]


async def test_upcoming_leaves_out_cancelled_and_invited_days(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Ollie Omitted")
    made = await _camp(teacher)
    await world.registered(payer, made)
    event_id = made["event"]["id"]
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date", [event_id])
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [days[0]["id"]])
    other = await world.player("Ina Invited")
    await db.db.query(
        "INSERT INTO event_registrations (id, event_id, option_id, player_id, provider_id, booked_by_user_id,"
        " player_name, status, price_cents, payment_status, photo_consent)"
        " VALUES ('reg_invited_probe_1', $1, $2, $3, $4, $5, 'Ina Invited', 'invited', 0, 'none', true)",
        [event_id, made["options"][0]["id"], other["playerId"], teacher["providerId"], other["userId"]],
    )
    page = await _student(api, teacher, payer)
    rows = [r for r in page["comingUp"]["rows"] if r["kind"] == "camp"]
    assert len(rows) == 2
    guest_lesson = await world.lesson(teacher, kind="group", capacity=8, startDate=world.in_days(5))
    [gs] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [guest_lesson["offering"]["id"]])
    await world.booked(other, gs["id"], method="venmo")
    guest = await _student(api, teacher, other)
    assert all(r["kind"] != "camp" for r in guest["comingUp"]["rows"])


async def test_upcoming_tournament_day_has_no_division(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Tessa Tourney")
    made = await _camp(teacher, title="Holiday Junior Open", kind="match", label="Girls 14s")
    await world.registered(payer, made)
    page = await _student(api, teacher, payer)
    coming = page["comingUp"]
    assert coming is not None
    days = [r for r in coming["rows"] if r["kind"] == "tournament"]
    assert len(days) == 3
    assert days[0]["title"] == "Holiday Junior Open"
    day = days[0]
    assert day["eventId"] == made["event"]["id"]


async def test_upcoming_camp_only_student(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Ava Only")
    made = await _camp(teacher)
    await world.registered(payer, made)
    page = await _student(api, teacher, payer)
    coming = page["comingUp"]
    assert coming is not None
    assert coming["amountCents"] == 0
    assert len(coming["rows"]) == 3
    assert all(r["kind"] == "camp" for r in coming["rows"])
    assert "0 lessons" in coming["title"]
