import re
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.students.service.joining import add_client
from tests import world
from tests.api.people import on_the_phone

PRICE = 9000


def _late_amounts(sentences: dict[str, str]) -> list[int]:
    found = []
    for text in sentences.values():
        for m in re.findall(r"\$([\d,]+)(?: late fee|.*late fee is \$[\d,]+)?", text):
            found.append(int(m.replace(",", "")))
    fees = []
    for text in sentences.values():
        for m in re.findall(r"late fee is \$([\d,]+)", text):
            fees.append(int(m.replace(",", "")))
        for m in re.findall(r"If you cancel: \$([\d,]+) late fee", text):
            fees.append(int(m.replace(",", "")))
        for m in re.findall(r"you still owe \$([\d,]+)", text):
            fees.append(int(m.replace(",", "")))
    return found, fees


async def _coach(window: int, pct: int) -> dict:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_jq_' || substring(md5(random()::text) from 1 for 8),"
        " charges_enabled = true, venmo_handle = 'coachv', cancel_window_hours = $2, late_cancel_fee_pct = $3 WHERE id = $1",
        [teacher["providerId"], window, pct],
    )
    return teacher


async def _session(teacher: dict, price: int = PRICE) -> str:
    lesson = await world.lesson(teacher, kind="group", capacity=8, priceCents=price, methods=["card", "venmo", "cash"], audience="all")
    [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    return s["id"]


async def _player(name: str) -> tuple[dict, str, dict]:
    person = await world.player(name)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    return person, me["id"], await on_the_phone(person)


@pytest.mark.parametrize(("pct", "window"), [(0, 0), (0, 24), (50, 0), (50, 24), (50, 72), (100, 0), (100, 24), (100, 72)])
async def test_join_quote_late_fee_matches_pct(api: httpx.AsyncClient, pct: int, window: int) -> None:
    teacher = await _coach(window, pct)
    session_id = await _session(teacher)
    _person, player_id, phone = await _player(f"Joiner {pct} {window}")
    quote = (await api.get(f"/v1/sessions/{session_id}/join-quote", headers=phone, params={"playerId": player_id})).json()
    assert quote["lateCancelCents"] == round(PRICE * pct / 100)
    assert quote["cancelWindowHours"] == window
    if pct == 0 or window == 0:
        assert quote["cancelState"] == "no_fee"
    if pct == 0:
        assert quote["terms"]["sentences"]["cash"] == "Free to cancel until it starts."
    else:
        _all, fees = _late_amounts(quote["terms"]["sentences"])
        assert fees and all(f * 100 == quote["lateCancelCents"] for f in fees)


@pytest.mark.parametrize("later", [6000, 9000, 12000])
async def test_join_quote_invitation_keeps_sixty(api: httpx.AsyncClient, later: int) -> None:
    teacher = await _coach(24, 50)
    _person, player_id, phone = await _player(f"Invited {later}")
    await add_client(db.db, teacher["providerId"], player_id, "booking")
    session_id = await _session(teacher, 6000)
    coach = await on_the_phone(teacher)
    sent = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": player_id})
    assert sent.status_code == 201, sent.text[:300]
    await db.db.query("UPDATE sessions SET price_cents = $1 WHERE id = $2", [later, session_id])
    quote = (await api.get(f"/v1/sessions/{session_id}/join-quote", headers=phone, params={"playerId": player_id})).json()
    assert (quote["priceCents"], quote["owesIfAcceptedCents"], quote["lateCancelCents"]) == (6000, 6000, 3000)
    _all, fees = _late_amounts(quote["terms"]["sentences"])
    assert fees and all(f * 100 == 3000 for f in fees)
    card = quote["terms"]["sentences"]["card"]
    assert "$30" in card and "$45" not in card and "$90" not in card and "$120" not in card


async def test_offered_place_late_fee_matches_pct(api: httpx.AsyncClient) -> None:
    teacher = await _coach(24, 50)
    session_id = await _session(teacher)
    _p1, _m1, phone1 = await _player("Seeder One")
    _p2, _m2, phone2 = await _player("Waiter Two")
    await db.db.query("UPDATE sessions SET capacity = 1 WHERE id = $1", [session_id])
    first = await api.post("/v1/bookings", headers={**phone1, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "venmo"})
    assert first.status_code == 201, first.text[:300]
    second = await api.post("/v1/bookings", headers={**phone2, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "venmo"})
    assert second.status_code == 201, second.text[:300]
    wid = second.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [first.json()["booking"]["id"]])
    from app.core.db import tx
    from app.domains.bookings.service.allocation import promote_waitlist
    from app.domains.schedule.service.sessions import require_session

    async with tx() as t:
        await promote_waitlist(t, await require_session(t, session_id))
    place = (await api.get(f"/v1/bookings/{wid}/wait-place", headers=phone2)).json()
    assert place["state"] == "offered"
    assert place["lateCancelCents"] == 4500


async def test_invitation_owed_after_late_cancel(api: httpx.AsyncClient) -> None:
    teacher = await _coach(24, 50)
    _person, player_id, phone = await _player("Late Invited")
    await add_client(db.db, teacher["providerId"], player_id, "booking")
    session_id = await _session(teacher, 6000)
    coach = await on_the_phone(teacher)
    sent = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": player_id})
    assert sent.status_code == 201, sent.text[:300]
    bid = sent.json()["bookingId"]
    await db.db.query(
        "UPDATE sessions SET price_cents = 9000, starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1", [session_id]
    )
    quote = (await api.get(f"/v1/sessions/{session_id}/join-quote", headers=phone, params={"playerId": player_id})).json()
    assert quote["lateCancelCents"] == 3000
    acc = await api.post(f"/v1/bookings/{bid}/accept-invite", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert acc.status_code == 200, acc.text[:300]
    gone = await api.post(f"/v1/bookings/{bid}/cancel", headers={**phone, "Idempotency-Key": uuid4().hex}, json={})
    assert gone.status_code == 200, gone.text[:300]
    [row] = await db.db.query("SELECT balance_due_cents AS due FROM bookings WHERE id = $1", [bid])
    assert row["due"] == quote["lateCancelCents"] == 3000
