import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def _bill_world(api: httpx.AsyncClient) -> tuple[dict, dict, str, dict]:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    assert (await api.post("/v1/coach/payouts/connect", headers=coach)).status_code == 200
    handle = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert handle.status_code == 200, handle.text[:200]
    group = await world.lesson(teacher, title="Junior Development", priceCents=4000, methods=["venmo"], audience="juniors")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    person = await world.player("Pat Parent")
    noah = await world.junior(person, "Noah Kim", 2015)
    leo = await world.junior(person, "Leo Kim", 2017)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    booking = await world.booked(person, session["id"], method="venmo", playerIds=[noah["id"], leo["id"]])
    assert booking["order"]["totalCents"] == 8000
    return teacher, person, booking["order"]["id"], coach


async def _bodies(kind: str) -> list[tuple[str, str]]:
    rows = await _db.db.query("SELECT audience, body FROM messages WHERE update_kind = $1 ORDER BY created_at", [kind])
    return [(r["audience"], r["body"]) for r in rows]


async def test_lesson_bill_posts_one_line_per_side(api: httpx.AsyncClient) -> None:
    _teacher, person, oid, coach = await _bill_world(api)
    mine = await on_the_phone(person)
    sent = await api.post(f"/v1/orders/{oid}/mark-sent", headers=mine, json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    lines = await _bodies("payment_sent")
    assert len(lines) == 2
    by_aud = dict(lines)
    assert by_aud["coach"].startswith("Pat says they sent $80 by Venmo for Noah and Leo · Junior Development, ")
    assert by_aud["others"].startswith("You told Alex that you paid $80 by Venmo for Noah and Leo · Junior Development, ")
    paid = await api.post(f"/v1/orders/{oid}/mark-paid", headers=coach, json={"method": "venmo"})
    assert paid.is_success, paid.text[:300]
    got = await _bodies("payment_received")
    assert len(got) == 2
    by_aud = dict(got)
    assert by_aud["coach"].startswith("You got $80 from Pat for Noah and Leo · Junior Development, ")
    assert by_aud["others"].startswith("Alex got your $80 for Noah and Leo · Junior Development, ")


async def _single_world(api: httpx.AsyncClient, *, kind: str, title: str, price: int, junior: bool) -> tuple[dict, dict, str, str, dict]:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    handle = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert handle.status_code == 200, handle.text[:200]
    group = await world.lesson(
        teacher,
        kind=kind,
        title=title,
        priceCents=price,
        methods=["venmo"],
        audience="juniors" if junior else "adults",
        capacity=1 if kind == "private" else 2,
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    person = await world.player("Dave Lee")
    if junior:
        leo = await world.junior(person, "Leo Kim", 2016)
        await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [leo["id"]])
        booking = await world.booked(person, session["id"], method="venmo", playerIds=[leo["id"]])
    else:
        booking = await world.booked(person, session["id"], method="venmo")
    return teacher, person, session["id"], booking["booking"]["id"], coach


async def _session_day(session_id: str) -> str:
    from zoneinfo import ZoneInfo

    [row] = await _db.db.query(
        "SELECT s.starts_at AS at, o.timezone AS tz FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [session_id]
    )
    at = row["at"].astimezone(ZoneInfo(row["tz"]))
    return f"{at:%a}, {at:%b} {at.day}"


async def test_single_lesson_lines_carry_the_day(api: httpx.AsyncClient) -> None:
    _teacher, person, session_id, bid, coach = await _single_world(api, kind="private", title="Cardio Tennis", price=3500, junior=True)
    day = await _session_day(session_id)
    mine = await on_the_phone(person)
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=mine, json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    by_aud = dict(await _bodies("payment_sent"))
    assert by_aud["coach"] == f"Dave says they sent $35 by Venmo for Leo’s private lesson, {day}."
    assert by_aud["others"] == f"You told Alex that you paid $35 by Venmo for Leo’s private lesson, {day}."
    paid = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=coach, json={})
    assert paid.is_success, paid.text[:300]
    by_aud = dict(await _bodies("payment_received"))
    assert by_aud["coach"] == f"You got $35 from Dave for Leo’s private lesson, {day}."
    assert by_aud["others"] == f"Alex got your $35 for Leo’s private lesson, {day}."


async def test_single_adult_group_line_carries_the_day(api: httpx.AsyncClient) -> None:
    _teacher, person, session_id, bid, coach = await _single_world(api, kind="group", title="Cardio Tennis", price=2500, junior=False)
    day = await _session_day(session_id)
    mine = await on_the_phone(person)
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=mine, json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    by_aud = dict(await _bodies("payment_sent"))
    assert by_aud["coach"] == f"Dave says they sent $25 by Venmo for a spot in Cardio Tennis, {day}."
    paid = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=coach, json={})
    assert paid.is_success, paid.text[:300]
    by_aud = dict(await _bodies("payment_received"))
    assert by_aud["coach"] == f"You got $25 from Dave for Cardio Tennis, {day}."
    assert by_aud["others"] == f"Alex got your $25 for Cardio Tennis, {day}."


async def test_single_reminder_carries_the_day(api: httpx.AsyncClient) -> None:
    _teacher, _person, session_id, bid, coach = await _single_world(api, kind="group", title="Cardio Tennis", price=2500, junior=False)
    day = await _session_day(session_id)
    reminded = await api.post("/v1/coach/money/reminders", headers=coach, json={"bookingId": bid})
    assert reminded.is_success, reminded.text[:300]
    lines = await _bodies("payment_remind")
    assert len(lines) == 2
    assert all(f"Cardio Tennis, {day}" in body for _, body in lines)
