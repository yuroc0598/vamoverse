import re
from datetime import date

import httpx

from app.core import db, ids
from app.shared.time import format_date_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


async def _setup(api: httpx.AsyncClient, *, second: bool, capacity: int = 4) -> dict:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    group = await world.lesson(
        teacher,
        title="3.5 Doubles Clinic",
        capacity=capacity,
        priceCents=4000,
        methods=["card", "venmo"],
        startDate=world.in_days(2),
        startTime="18:00",
    )
    offering_id = group["offering"]["id"]
    [first] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering_id])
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
    return {"coach": coach, "dave": await on_the_phone(parent), "parent": parent, "session_id": evening, "offering_id": offering_id}


async def _dated(session_id: str) -> tuple[str, str, str]:
    [row] = await db.db.query(
        'SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1', [session_id]
    )
    dated = format_date_time(row["startsAt"], row["timezone"], {"hour": None, "minute": None})
    month = format_date_time(row["startsAt"], row["timezone"], {"weekday": None, "hour": None, "minute": None})
    weekday = date.fromisoformat(world.in_days(2)).strftime("%A")
    return dated, month, weekday


async def test_class_cancel_names_the_time(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, second=True)
    await world.booked(ctx["parent"], ctx["session_id"], method="venmo")
    gone = await api.post(f"/v1/coach/sessions/{ctx['session_id']}/cancel", headers=keyed(ctx["coach"]), json={"reason": "Rain"})
    assert gone.status_code == 200, gone.text[:400]
    _, _, weekday = await _dated(ctx["session_id"])
    [msg] = await db.db.query("SELECT body FROM messages WHERE event_key = $1 AND audience = 'others'", [f"lesson_cancelled:{ctx['session_id']}:c"])
    assert msg["body"] == f"Alex cancelled 3.5 Doubles Clinic on {weekday} at 8 PM."


async def test_class_refund_names_the_time(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, second=True)
    made = await world.booked(ctx["parent"], ctx["session_id"], method="card")
    [pay] = await db.db.query(
        "SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1", [made["bookings"][0]["id"]]
    )
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": pay["id"]})
    gone = await api.post(f"/v1/coach/sessions/{ctx['session_id']}/cancel", headers=keyed(ctx["coach"]), json={"reason": "Rain"})
    assert gone.status_code == 200, gone.text[:400]
    dated, _, _ = await _dated(ctx["session_id"])
    ledger = await api.get("/v1/money/ledger", headers=ctx["dave"])
    rows = [r for m in ledger.json().get("completed", []) for r in m.get("rows", []) if r.get("state") == "refunded"]
    assert len(rows) == 1
    assert rows[0]["forText"] == f"For {dated} at 8 PM"
    assert rows[0]["whenText"] == f"{dated} at 8 PM"


async def test_class_waitlist_names_the_time(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, second=True, capacity=1)
    other = await world.player("Maya Chen")
    await world.booked(other, ctx["session_id"], method="venmo")
    made = await world.booked(ctx["parent"], ctx["session_id"], method="venmo")
    assert made["bookings"][0]["status"] == "waitlisted"
    dated, _, _ = await _dated(ctx["session_id"])
    [msg] = await db.db.query("SELECT body FROM messages WHERE event_key = $1 AND audience = 'others'", [f"waitlist:{made['bookings'][0]['id']}:spot"])
    assert msg["body"] == f"You’re #1 on the waitlist for 3.5 Doubles Clinic on {dated} at 8 PM."


async def test_class_payment_names_the_time(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, second=True)
    made = await world.booked(ctx["parent"], ctx["session_id"], method="venmo")
    booking_id = made["bookings"][0]["id"]
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=keyed(ctx["dave"]), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:400]
    _, month, _ = await _dated(ctx["session_id"])
    short = _SHORT[date.fromisoformat(world.in_days(2)).weekday()]
    [msg] = await db.db.query("SELECT body FROM messages WHERE event_key LIKE $1 AND audience = 'others'", [f"payment_sent:{booking_id}:%"])
    assert msg["body"] == f"You told Alex that you paid $40 by Venmo for a spot in 3.5 Doubles Clinic, {short}, {month} at 8 PM."


async def test_lone_class_session_names_no_time(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, second=False)
    await world.booked(ctx["parent"], ctx["session_id"], method="venmo")
    gone = await api.post(f"/v1/coach/sessions/{ctx['session_id']}/cancel", headers=keyed(ctx["coach"]), json={"reason": "Rain"})
    assert gone.status_code == 200, gone.text[:400]
    _, _, weekday = await _dated(ctx["session_id"])
    [msg] = await db.db.query("SELECT body FROM messages WHERE event_key = $1 AND audience = 'others'", [f"lesson_cancelled:{ctx['session_id']}:c"])
    assert msg["body"] == f"Alex cancelled 3.5 Doubles Clinic on {weekday}."
