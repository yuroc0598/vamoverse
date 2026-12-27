import re
from datetime import timedelta
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.core.db import tx
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.schedule.service.sessions import require_session
from app.domains.students.service.joining import add_client
from tests import world
from tests.api.people import on_the_phone


async def _coach(window: int, pct: int) -> dict:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_jr_' || substring(md5(random()::text) from 1 for 8),"
        " charges_enabled = true, venmo_handle = 'coachv', cancel_window_hours = $2, late_cancel_fee_pct = $3 WHERE id = $1",
        [teacher["providerId"], window, pct],
    )
    return teacher


async def _player() -> tuple[dict, str, dict]:
    person = await world.player("Jon Rule")
    jon = await world.junior(person, "Jon Kid", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [jon["id"]])
    return person, jon["id"], await on_the_phone(person)


async def _invite(api: httpx.AsyncClient, teacher: dict, session_id: str, player_id: str) -> str:
    coach = await on_the_phone(teacher)
    sent = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": player_id})
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["bookingId"]


async def _sheet(api: httpx.AsyncClient, mine: dict, session_id: str, player_id: str) -> dict:
    quote = await api.get(f"/v1/sessions/{session_id}/join-quote", headers=mine, params={"playerId": player_id})
    assert quote.status_code == 200, quote.text[:300]
    return quote.json()


def _fee_in_sentences(sentences: dict[str, str]) -> list[int]:
    fees = []
    for text in sentences.values():
        for m in re.findall(r"late fee is \$([\d,]+)", text):
            fees.append(int(m.replace(",", "")) * 100)
        for m in re.findall(r"If you cancel: \$([\d,]+) late fee", text):
            fees.append(int(m.replace(",", "")) * 100)
        for m in re.findall(r"you still owe \$([\d,]+)", text):
            fees.append(int(m.replace(",", "")) * 100)
    return fees


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ((24, 50), (48, 50)),
        ((48, 50), (24, 50)),
        ((24, 50), (24, 100)),
        ((24, 100), (24, 50)),
        ((24, 50), (48, 100)),
        ((48, 100), (24, 50)),
    ],
)
async def test_invite_keeps_its_rules(api: httpx.AsyncClient, old: tuple[int, int], new: tuple[int, int]) -> None:
    teacher = await _coach(*old)
    _person, player_id, mine = await _player()
    await add_client(db.db, teacher["providerId"], player_id, "booking")
    lesson = await world.lesson(teacher, kind="group", capacity=8, priceCents=4000, methods=["card", "venmo", "cash"], audience="all")
    [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    bid = await _invite(api, teacher, s["id"], player_id)
    await db.db.query("UPDATE providers SET cancel_window_hours = $2, late_cancel_fee_pct = $3 WHERE id = $1", [teacher["providerId"], *new])
    sheet = await _sheet(api, mine, s["id"], player_id)
    assert (sheet["cancelWindowHours"], sheet["lateCancelCents"]) == (old[0], round(4000 * old[1] / 100))
    if old[1] > 0:
        fees = _fee_in_sentences(sheet["terms"]["sentences"])
        assert fees and all(f == sheet["lateCancelCents"] for f in fees)
    acc = await api.post(f"/v1/bookings/{bid}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert acc.status_code == 200, acc.text[:300]
    [row] = await db.db.query("SELECT price_cents AS p, cancel_window_hours AS w, late_cancel_fee_pct AS pct FROM bookings WHERE id = $1", [bid])
    assert (row["p"], row["w"], row["pct"]) == (4000, old[0], old[1])


async def test_weekly_invite_keeps_rules_each_date(api: httpx.AsyncClient) -> None:
    teacher = await _coach(24, 50)
    _person, player_id, mine = await _player()
    await add_client(db.db, teacher["providerId"], player_id, "booking")
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=4000,
        methods=["card"],
        audience="all",
        startDate=world.in_days(4),
        repeat_weekdays=sorted({world.weekday_in(4), world.weekday_in(11), world.weekday_in(18)}),
        end_date=world.in_days(18),
    )
    dates = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    assert len(dates) == 3
    for d in dates:
        await _invite(api, teacher, d["id"], player_id)
    await db.db.query("UPDATE providers SET cancel_window_hours = 72, late_cancel_fee_pct = 100 WHERE id = $1", [teacher["providerId"]])
    for d in dates:
        sheet = await _sheet(api, mine, d["id"], player_id)
        assert (sheet["cancelWindowHours"], sheet["lateCancelCents"]) == (24, 2000)
        fees = _fee_in_sentences(sheet["terms"]["sentences"])
        assert fees and all(f == 2000 for f in fees)


@pytest.mark.parametrize("timing", ["at_booking", "day_before", "after_session"])
async def test_invite_charge_time_follows_invite_window(api: httpx.AsyncClient, timing: str) -> None:
    teacher = await _coach(24, 50)
    _person, player_id, mine = await _player()
    await add_client(db.db, teacher["providerId"], player_id, "booking")
    lesson = await world.lesson(
        teacher, kind="group", capacity=8, priceCents=4000, methods=["card"], audience="all", card_timing=timing, startDate=world.in_days(4)
    )
    [s] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await _invite(api, teacher, s["id"], player_id)
    await db.db.query("UPDATE providers SET cancel_window_hours = 72, late_cancel_fee_pct = 100 WHERE id = $1", [teacher["providerId"]])
    sheet = await _sheet(api, mine, s["id"], player_id)
    assert (sheet["cancelWindowHours"], sheet["lateCancelCents"]) == (24, 2000)
    free_until = (s["starts_at"] - timedelta(hours=24)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    assert sheet["freeCancelUntil"] == free_until
    if timing == "day_before":
        assert sheet["terms"]["chargeAt"] == sheet["freeCancelUntil"]
        assert "when free cancelling ends" in sheet["terms"]["sentences"]["card"]
    elif timing == "after_session":
        assert "charged after the lesson" in sheet["terms"]["sentences"]["card"]
    else:
        assert "charged now" in sheet["terms"]["sentences"]["card"]
    changed = (s["starts_at"] - timedelta(hours=72)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    assert changed != sheet["freeCancelUntil"]


async def test_an_offered_spot_keeps_its_price_and_rules(api: httpx.AsyncClient) -> None:
    teacher = await _coach(24, 50)
    _person, player_id, mine = await _player()
    lesson = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["card", "venmo", "cash"], audience="all")
    [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    seat = await world.booked(await world.player("Seat Sam"), s["id"], method="venmo")
    once = {**mine, "Idempotency-Key": uuid4().hex}
    waits = await api.post("/v1/bookings", headers=once, json={"sessionId": s["id"], "playerIds": [player_id], "method": "venmo"})
    assert waits.status_code == 201, waits.text[:300]
    bid = waits.json()["booking"]["id"]
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [seat["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, s["id"]))
    [offered] = await db.db.query("SELECT status, price_cents AS p FROM bookings WHERE id = $1", [bid])
    assert (offered["status"], offered["p"]) == ("offered", 4000)
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [s["id"]])
    await db.db.query("UPDATE providers SET cancel_window_hours = 48, late_cancel_fee_pct = 100 WHERE id = $1", [teacher["providerId"]])
    sheet = await _sheet(api, mine, s["id"], player_id)
    assert (sheet["priceCents"], sheet["cancelWindowHours"], sheet["lateCancelCents"]) == (4000, 24, 2000)
    assert set(_fee_in_sentences(sheet["terms"]["sentences"])) == {2000}
    place = (await api.get(f"/v1/bookings/{bid}/wait-place", headers=mine)).json()
    took = await api.post(
        f"/v1/bookings/{bid}/take-offer", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"version": place["version"], "method": "venmo"}
    )
    assert took.status_code == 200, took.text[:300]
    [row] = await db.db.query("SELECT status, price_cents AS p, cancel_window_hours AS w, late_cancel_fee_pct AS pct FROM bookings WHERE id = $1", [bid])
    assert tuple(row.values()) == ("confirmed", 4000, 24, 50)


async def test_no_invitation_follows_current_rules(api: httpx.AsyncClient) -> None:
    teacher = await _coach(24, 50)
    _person, player_id, mine = await _player()
    lesson = await world.lesson(teacher, kind="group", capacity=8, priceCents=4000, methods=["card"], audience="all")
    [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await db.db.query("UPDATE providers SET cancel_window_hours = 48, late_cancel_fee_pct = 100 WHERE id = $1", [teacher["providerId"]])
    sheet = await _sheet(api, mine, s["id"], player_id)
    assert (sheet["cancelWindowHours"], sheet["lateCancelCents"]) == (48, 4000)


async def test_confirm_sheet_open_while_rules_changed(api: httpx.AsyncClient) -> None:
    teacher = await _coach(24, 50)
    _person, player_id, mine = await _player()
    await add_client(db.db, teacher["providerId"], player_id, "booking")
    lesson = await world.lesson(teacher, kind="group", capacity=8, priceCents=4000, methods=["card", "venmo"], audience="all")
    [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    bid = await _invite(api, teacher, s["id"], player_id)
    before = await _sheet(api, mine, s["id"], player_id)
    await db.db.query("UPDATE providers SET cancel_window_hours = 72, late_cancel_fee_pct = 0 WHERE id = $1", [teacher["providerId"]])
    reopened = await _sheet(api, mine, s["id"], player_id)
    assert (reopened["cancelWindowHours"], reopened["lateCancelCents"]) == (24, 2000)
    acc = await api.post(f"/v1/bookings/{bid}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert acc.status_code == 200, acc.text[:300]
    [row] = await db.db.query("SELECT price_cents AS p, cancel_window_hours AS w, late_cancel_fee_pct AS pct FROM bookings WHERE id = $1", [bid])
    assert (row["p"], row["w"], row["pct"]) == (4000, 24, 50)
    assert (before["cancelWindowHours"], before["lateCancelCents"]) == (24, 2000)
