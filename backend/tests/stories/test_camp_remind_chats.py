from datetime import date, timedelta

import httpx

from app.core import db
from app.domains.payments.service.camp_day_text import confirm_day
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    [provider] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider["id"]})
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coachvenmo' WHERE id = $1", [provider["id"]])
    assert connected.status_code in (200, 201), connected.text[:200]
    return coach_headers


async def _family_two(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    return await on_the_phone(parent), noah["id"], leo["id"]


async def _remind_lines(api: httpx.AsyncClient, headers: dict[str, str]) -> list[str]:
    threads = (await api.get("/v1/threads", headers=headers)).json()["items"]
    [direct] = [t for t in threads if t["kind"] == "direct"]
    messages = (await api.get(f"/v1/threads/{direct['id']}/messages", headers=headers)).json()["messages"]
    return [m["body"] for m in messages if m["body"].startswith("Reminder: ")]


def _want_days(start: str, end: str) -> str:
    first = date.fromisoformat(start)
    last = date.fromisoformat(end)
    parts = []
    day = first
    while day <= last:
        label = f"{day:%b} {day.day}"
        parts.append(label if day.year == first.year else f"{label}, {day.year}")
        day += timedelta(days=1)
    return ", ".join(parts[:-1]) + " and " + parts[-1]


async def test_51_order_and_signup_reminds_land_in_both_chats(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    start = (date.today() + timedelta(days=9)).isoformat()
    end = (date.today() + timedelta(days=12)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    option_id = created.json()["options"][0]["id"]
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    order_id = made.json()["order"]["id"]

    reminded = await api.post("/v1/coach/money/reminders", headers=keyed(coach), json={"orderId": order_id})
    assert reminded.is_success, reminded.text[:300]
    coach_lines = await _remind_lines(api, coach)
    family_lines = await _remind_lines(api, parent)
    assert coach_lines == [f"Reminder: $300 for Winter Junior Camp (Noah and Leo), {_want_days(start, end)}"], coach_lines
    assert family_lines == [f"Reminder: $300 for Winter Junior Camp (Noah and Leo), {_want_days(start, end)}"], family_lines


async def test_51_signup_remind_with_order_lands_in_both_chats(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    start = (date.today() + timedelta(days=9)).isoformat()
    end = (date.today() + timedelta(days=12)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    option_id = created.json()["options"][0]["id"]
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [_noah_reg, leo_reg] = made.json()["registrations"]

    single = await api.post("/v1/coach/money/reminders", headers=keyed(coach), json={"registrationId": leo_reg["id"]})
    assert single.is_success, single.text[:300]
    coach_lines = await _remind_lines(api, coach)
    family_lines = await _remind_lines(api, parent)
    assert coach_lines == [f"Reminder: $150 for Winter Junior Camp (Noah and Leo), {_want_days(start, end)}"], coach_lines
    assert family_lines == [f"Reminder: $150 for Winter Junior Camp (Noah and Leo), {_want_days(start, end)}"], family_lines


async def test_51_booking_order_remind_lands_in_both_chats(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    person = await world.player("Maya Ray")
    junior = await world.junior(person, "Junior Ray", 2016)
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    group = await world.lesson(teacher, priceCents=5000, methods=["cash"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"], playerIds=[mine["id"], junior["id"]])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    coach = await on_the_phone(teacher)
    reminded = await api.post("/v1/coach/money/reminders", headers=keyed({"authorization": coach["authorization"]}), json={"orderId": booking["order"]["id"]})
    assert reminded.is_success, reminded.text[:300]
    [when] = await db.db.query(
        'SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1', [session["id"]]
    )
    want = f"Reminder: $100 for Clinic, {confirm_day(when['startsAt'], when['timezone'])}"
    coach_lines = await _remind_lines(api, coach)
    family_lines = await _remind_lines(api, await on_the_phone(person))
    assert coach_lines == [want], coach_lines
    assert family_lines == [want], family_lines
