from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import clock, db
from app.core.db import tx
from app.domains.students.service.blocks import block_user
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> dict:
    teacher = await world.coach("Payee Pete")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'pete-venmo-1', zelle_contact = 'pete-zelle-1@example.com', safety_status = 'verified' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def test_session_read_shows_how_to_pay(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, kind="group", capacity=20, priceCents=4000, methods=["venmo", "zelle"])
    sid = await _session_id(group["offering"]["id"])
    payer = await world.player("Rita Reader")
    seen = await api.get(f"/v1/sessions/{sid}", headers=await on_the_phone(payer))
    assert seen.status_code == 200, seen.text[:200]
    pay = seen.json()["howToPay"]
    assert (pay["amountCents"], pay["amountText"]) == (4000, "$40")
    assert pay["venmo"]["handle"] == "pete-venmo-1"
    assert "pete-venmo-1" in pay["venmo"]["appUrl"] and "amount=40.00" in pay["venmo"]["appUrl"]
    assert pay["zelle"]["contact"] == "pete-zelle-1@example.com"
    assert pay["sent"] is None and pay["canMarkSent"] is True
    assert "Rita" in pay["note"]
    assert (await api.get(f"/v1/sessions/{sid}")).json()["howToPay"] is None
    assert (await api.get(f"/v1/sessions/{sid}", headers=await on_the_phone(teacher))).json()["howToPay"] is None


async def test_blocked_reader_never_sees_payee(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, kind="group", capacity=20, priceCents=4000, methods=["venmo", "zelle"])
    sid = await _session_id(group["offering"]["id"])
    payer = await world.player("Blocked Bea")
    async with tx() as t:
        await block_user(t, teacher["userId"], payer["userId"])
    seen = await api.get(f"/v1/sessions/{sid}", headers=await on_the_phone(payer))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["howToPay"] is None
    for raw in (seen.text, (await api.get(f"/v1/sessions/{sid}")).text):
        assert "pete-venmo-1" not in raw and "pete-zelle-1@example.com" not in raw


async def test_quote_carries_total_how_to_pay(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, kind="group", capacity=20, priceCents=4000, methods=["venmo"])
    sid = await _session_id(group["offering"]["id"])
    mom = await world.player("Quinn Quote")
    mine = await on_the_phone(mom)
    first = (await api.post("/v1/quotes", headers=mine, json={"sessionId": sid})).json()
    assert first["howToPay"]["amountCents"] == 4000
    assert "Quinn" in first["howToPay"]["note"] and "Clinic" in first["howToPay"]["note"]
    assert (await api.post("/v1/quotes", json={"sessionId": sid})).json()["howToPay"] is None


async def _slot_token(api: httpx.AsyncClient, teacher: dict) -> str:
    await db.db.query("UPDATE providers SET private_minutes = 60, rate_private_cents = 8000 WHERE id = $1", [teacher["providerId"]])
    phone = await on_the_phone(teacher)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})
    assert saved.status_code == 201, saved.text[:200]
    day = world.in_days(3)
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    added = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": uuid4().hex},
        json={
            "date": day,
            "startsAt": clock.iso(time_.zoned_to_utc(day, "09:00", read["timezone"])),
            "endsAt": clock.iso(time_.zoned_to_utc(day, "12:00", read["timezone"])),
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": read["revision"],
        },
    )
    assert added.status_code == 201, added.text[:200]
    slug = (await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]]))[0]["slug"]
    found = await api.get(f"/v1/coaches/{slug}/open-times", headers=await on_the_phone(await world.player("Slot Sal")))
    day_row = next(row for row in found.json()["days"] if row["date"] == day)
    return day_row["slots"][0]["slotToken"]


async def test_slot_quote_carries_how_to_pay(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    token = await _slot_token(api, teacher)
    payer = await world.player("Sue Slot")
    quoted = await api.post("/v1/open-times/quote", headers=await on_the_phone(payer), json={"slotToken": token})
    assert quoted.status_code == 200, quoted.text[:200]
    pay = quoted.json()["howToPay"]
    assert pay["amountCents"] == 8000
    assert pay["venmo"]["handle"] == "pete-venmo-1" and "Sue" in pay["note"]
    assert (await api.post("/v1/open-times/quote", json={"slotToken": token})).json()["howToPay"] is None


async def test_offered_and_invited_detail_carry_how_to_pay(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["venmo"])
    sid = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Ted"), sid, method="venmo")
    payer = await world.player("Offered Olly")
    mine = await on_the_phone(payer)
    joined = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": sid, "waitlistPlayerIds": [payer["playerId"]]})
    assert joined.status_code == 201, joined.text[:200]
    booking_id = joined.json()["waitlisted"][0]["id"]
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [sid])
    from app.domains.bookings.service.allocation import promote_waitlist
    from app.domains.schedule.service.sessions import require_session

    async with tx() as t:
        await promote_waitlist(t, await require_session(t, sid))
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
    assert seen.status_code == 200, seen.text[:200]
    pay = seen.json()["howToPay"]
    assert pay["amountCents"] == 4000 and pay["venmo"]["handle"] == "pete-venmo-1"
    group2 = await world.lesson(teacher, kind="group", capacity=20, priceCents=4000, methods=["venmo"])
    sid2 = await _session_id(group2["offering"]["id"])
    guest = await world.player("Ingrid Invite")
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    await world.booked(guest, await _session_id(feeder["offering"]["id"]), method="venmo")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [guest["userId"]])
    coach = await on_the_phone(teacher)
    made = await api.post(f"/v1/coach/sessions/{sid2}/invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": me["id"]})
    assert made.status_code == 201, made.text[:200]
    invited = await api.get(f"/v1/bookings/{made.json()['bookingId']}", headers=await on_the_phone(guest))
    assert invited.status_code == 200, invited.text[:200]
    assert invited.json()["howToPay"]["venmo"]["handle"] == "pete-venmo-1"


async def test_full_past_cancelled_archived_hide_how_to_pay(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    viewer = await world.player("Null Ned")
    headers = await on_the_phone(viewer)
    group = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["venmo"])
    sid = await _session_id(group["offering"]["id"])
    assert (await api.get(f"/v1/sessions/{sid}", headers=headers)).json()["howToPay"] is not None
    await world.booked(await world.player("Seat Ted"), sid, method="venmo")
    assert (await api.get(f"/v1/sessions/{sid}", headers=headers)).json()["howToPay"] is None
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours' WHERE id = $1", [sid])
    assert (await api.get(f"/v1/sessions/{sid}", headers=headers)).json()["howToPay"] is None
    await db.db.query(
        "UPDATE sessions SET starts_at = now() + interval '2 days', ends_at = now() + interval '2 days 1 hour', status = 'cancelled' WHERE id = $1", [sid]
    )
    assert (await api.get(f"/v1/sessions/{sid}", headers=headers)).json()["howToPay"] is None
    await db.db.query("UPDATE sessions SET status = 'scheduled' WHERE id = $1", [sid])
    await db.db.query("UPDATE offerings SET status = 'archived' WHERE id = $1", [group["offering"]["id"]])
    assert (await api.get(f"/v1/sessions/{sid}", headers=headers)).json()["howToPay"] is None


async def test_offered_viewer_sees_how_to_pay_on_full_class(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["venmo"])
    sid = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Ted"), sid, method="venmo")
    payer = await world.player("Offered Olly")
    mine = await on_the_phone(payer)
    joined = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": sid, "waitlistPlayerIds": [payer["playerId"]]})
    assert joined.status_code == 201, joined.text[:200]
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [sid])
    from app.domains.bookings.service.allocation import promote_waitlist
    from app.domains.schedule.service.sessions import require_session

    async with tx() as t:
        await promote_waitlist(t, await require_session(t, sid))
    seen = await api.get(f"/v1/sessions/{sid}", headers=mine)
    assert seen.json()["howToPay"]["venmo"]["handle"] == "pete-venmo-1"
    stranger = await api.get(f"/v1/sessions/{sid}", headers=await on_the_phone(await world.player("Stranger Sam")))
    assert stranger.json()["howToPay"] is None


async def test_ineligible_and_cash_only_hide_how_to_pay(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    kids = await world.lesson(teacher, kind="group", capacity=20, priceCents=4000, methods=["venmo"], audience="juniors")
    adult = await world.player("Adult Amy")
    assert (await api.get(f"/v1/sessions/{await _session_id(kids['offering']['id'])}", headers=await on_the_phone(adult))).json()["howToPay"] is None
    cash = await world.lesson(teacher, kind="group", capacity=20, priceCents=4000, methods=["cash"])
    assert (await api.get(f"/v1/sessions/{await _session_id(cash['offering']['id'])}", headers=await on_the_phone(adult))).json()["howToPay"] is None


async def test_lists_never_carry_how_to_pay(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    await world.lesson(teacher, kind="group", capacity=20, priceCents=4000, methods=["venmo"])
    found = await api.get("/v1/sessions", headers=await on_the_phone(await world.player("List Lucy")))
    assert found.status_code == 200, found.text[:200]
    assert "howToPay" not in found.text


async def test_blocked_manager_hides_detail_how_to_pay(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["venmo"], audience="all")
    sid = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Ted"), sid, method="venmo")
    mom = await world.player("Manager May")
    kid = await world.junior(mom, "Kid Kyle", 2016)
    mine = await on_the_phone(mom)
    joined = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": sid, "waitlistPlayerIds": [kid["id"]]})
    assert joined.status_code == 201, joined.text[:300]
    booking_id = joined.json()["waitlisted"][0]["id"]
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [sid])
    from app.domains.bookings.service.allocation import promote_waitlist
    from app.domains.schedule.service.sessions import require_session

    async with tx() as t:
        await promote_waitlist(t, await require_session(t, sid))
    dad = await world.player("Manager Dan")
    await db.db.query("UPDATE players SET guardian_user_id = $1 WHERE id = $2", [dad["userId"], kid["id"]])
    async with tx() as t:
        await block_user(t, teacher["userId"], dad["userId"])
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(dad))).json()["howToPay"] is None
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()["howToPay"] is not None
