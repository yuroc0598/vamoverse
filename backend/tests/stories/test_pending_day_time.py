import re
from datetime import date

import httpx

from app.core import db, ids
from app.shared.time import format_date_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _setup(api: httpx.AsyncClient, *, second: bool) -> dict:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    group = await world.lesson(
        teacher, title="3.5 Doubles Clinic", capacity=4, priceCents=4000, methods=["card", "venmo"], startDate=world.in_days(2), startTime="18:00"
    )
    offering_id = group["offering"]["id"]
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering_id])
    evening = ids.new_id("ses")
    if second:
        await db.db.query(
            "INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents, status)"
            " SELECT $1, offering_id, provider_id, starts_at + interval '2 hours', ends_at + interval '2 hours', capacity, price_cents, status"
            " FROM sessions WHERE id = $2",
            [evening, first["id"]],
        )
    else:
        evening = first["id"]
    parent = await world.player("Dave Kim")
    [row] = await db.db.query(
        'SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1', [evening]
    )
    dated = format_date_time(row["startsAt"], row["timezone"], {"hour": None, "minute": None})
    return {"coach": coach, "dave": await on_the_phone(parent), "parent": parent, "session_id": evening, "dated": dated}


async def _pending_dates(api: httpx.AsyncClient, headers: dict[str, str], ref: str) -> list[str]:
    ledger = await api.get("/v1/money/ledger", headers=headers)
    return [r["dateText"] for r in ledger.json().get("pending", []) if r.get("ref") == ref]


async def test_pending_names_the_time_both_sides(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, second=True)
    made = await world.booked(ctx["parent"], ctx["session_id"], method="venmo")
    booking_id = made["bookings"][0]["id"]
    assert await _pending_dates(api, ctx["dave"], booking_id) == [f"{ctx['dated']} at 8 PM"]
    assert await _pending_dates(api, ctx["coach"], booking_id) == [f"{ctx['dated']} at 8 PM"]


async def test_completed_keeps_no_time_both_sides(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, second=True)
    made = await world.booked(ctx["parent"], ctx["session_id"], method="card")
    booking_id = made["bookings"][0]["id"]
    [pay] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1", [booking_id])
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": pay["id"]})
    for headers in (ctx["dave"], ctx["coach"]):
        ledger = await api.get("/v1/money/ledger", headers=headers)
        rows = [r for m in ledger.json().get("completed", []) for r in m.get("rows", []) if r.get("ref") == booking_id]
        assert len(rows) == 1
        assert " at " not in (rows[0]["dateText"] or "")


async def test_lone_pending_session_names_no_time(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, second=False)
    made = await world.booked(ctx["parent"], ctx["session_id"], method="venmo")
    booking_id = made["bookings"][0]["id"]
    assert await _pending_dates(api, ctx["dave"], booking_id) == [ctx["dated"]]


async def test_camp_pending_names_no_time(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    camp = await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="all",
        methods=["card"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    made = await world.registered(parent, camp, playerId=noah["id"], method="card")
    reg_id = made["registration"]["id"]
    dave = await on_the_phone(parent)
    start = date.fromisoformat(world.in_days(2))
    end = date.fromisoformat(world.in_days(4))
    first, last = (f"{day.strftime('%b')} {day.day}" for day in (start, end))
    if start.year != end.year:
        shown = f"{first}, {start.year} – {last}, {end.year}"
    else:
        shown = f"{first}–{end.day}" if start.month == end.month else f"{first} – {last}"
    assert await _pending_dates(api, dave, reg_id) == [shown]
