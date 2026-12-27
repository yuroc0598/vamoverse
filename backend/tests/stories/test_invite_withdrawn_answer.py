from uuid import uuid4

import httpx

from app.core import db
from app.core.db import tx
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.bookings.service.blocks import end_everything_between
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone


def _once(headers: dict[str, str]) -> dict[str, str]:
    return {**headers, "Idempotency-Key": uuid4().hex}


async def _setup(api: httpx.AsyncClient, name: str, methods: list[str], series: bool = False) -> dict:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = $2, venmo_handle = 'alex-tennis' WHERE id = $1",
        [teacher["providerId"], f"acct_{name}"],
    )
    parent = await world.player(name)
    asked = await request_connection(db.db, parent, teacher["userId"], None)
    await accept_request(db.db, teacher, asked["requestId"])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    extra = {"repeatWeekdays": [1, 3], "endDate": world.in_days(14)} if series else {}
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=methods, audience="all", forPlayerId=me["id"], **extra)
    [provider] = await db.db.query("SELECT display_name AS n FROM users WHERE id = $1", [teacher["userId"]])
    return {
        "teacher": teacher,
        "parent": parent,
        "coach": await on_the_phone(teacher),
        "mine": await on_the_phone(parent),
        "offering": lesson["offering"]["id"],
        "first": provider["n"].split(" ")[0],
    }


async def _invited(offering_id: str) -> list[str]:
    rows = await db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 AND b.status = 'invited' ORDER BY s.starts_at, s.id",
        [offering_id],
    )
    return [r["id"] for r in rows]


async def _withdraw(api: httpx.AsyncClient, coach: dict[str, str], booking_id: str) -> None:
    ended = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=coach, json={})
    assert ended.is_success, ended.text[:300]
    assert ended.json()["booking"]["status"] == "cancelled"


def _cancelled_answer(first: str) -> str:
    return f"{first} cancelled this invite. Nothing was booked or charged."


async def _no_money(booking_id: str) -> None:
    assert await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id]) == []
    [b] = await db.db.query("SELECT status, payment_status AS ps FROM bookings WHERE id = $1", [booking_id])
    assert (b["status"], b["ps"]) == ("cancelled", "none")


async def test_withdrawn_card_accept_names_the_cancellation(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Card", ["card"])
    [booking_id] = await _invited(home["offering"])
    await _withdraw(api, home["coach"], booking_id)
    tapped = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=_once(home["mine"]), json={"allInSeries": False, "method": "card"})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == _cancelled_answer(home["first"])
    assert tapped.json()["error"]["details"]["reason"] == "invite_cancelled"
    await _no_money(booking_id)


async def test_withdrawn_venmo_accept_names_the_cancellation(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Venmo", ["venmo"])
    [booking_id] = await _invited(home["offering"])
    await _withdraw(api, home["coach"], booking_id)
    tapped = await api.post(
        f"/v1/bookings/{booking_id}/accept-invite", headers=_once(home["mine"]), json={"allInSeries": False, "method": "venmo", "sent": True}
    )
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == _cancelled_answer(home["first"])
    await _no_money(booking_id)


async def test_withdrawn_prepaid_accept_names_the_cancellation(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Credit", ["cash"])
    [booking_id] = await _invited(home["offering"])
    await _withdraw(api, home["coach"], booking_id)
    tapped = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=_once(home["mine"]), json={"allInSeries": False, "useCredit": True})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == _cancelled_answer(home["first"])


async def test_withdrawn_decline_names_the_cancellation(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Decline", ["cash"])
    [booking_id] = await _invited(home["offering"])
    await _withdraw(api, home["coach"], booking_id)
    tapped = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=_once(home["mine"]), json={"allInSeries": False})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == _cancelled_answer(home["first"])
    assert tapped.json()["error"]["details"]["reason"] == "invite_cancelled"


async def test_withdrawn_weekly_refuses_instead_of_zero_confirmed(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Weekly", ["cash"], series=True)
    invited = await _invited(home["offering"])
    assert len(invited) >= 2
    for booking_id in invited:
        await _withdraw(api, home["coach"], booking_id)
    tapped = await api.post(f"/v1/bookings/{invited[0]}/accept-invite", headers=_once(home["mine"]), json={"allInSeries": True})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == _cancelled_answer(home["first"])


async def test_weekly_partial_withdrawal_confirms_the_rest(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Partial", ["cash"], series=True)
    invited = await _invited(home["offering"])
    assert len(invited) >= 2
    await _withdraw(api, home["coach"], invited[0])
    tapped = await api.post(f"/v1/bookings/{invited[1]}/accept-invite", headers=_once(home["mine"]), json={"allInSeries": True, "method": "cash"})
    assert tapped.status_code == 200, tapped.text[:300]
    assert tapped.json()["confirmed"] == len(invited) - 1


async def test_answered_before_stays_already_answered(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Twice", ["cash"])
    [booking_id] = await _invited(home["offering"])
    first = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=_once(home["mine"]), json={"allInSeries": False, "method": "cash"})
    assert first.status_code == 200, first.text[:300]
    again = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=_once(home["mine"]), json={"allInSeries": False})
    assert again.status_code == 409, again.text[:300]
    assert again.json()["error"]["message"] == "This invite was already answered."


async def test_timed_out_invite_says_expired(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Late", ["cash"])
    [booking_id] = await _invited(home["offering"])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    assert await expire_holds(db.db) == 1
    tapped = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=_once(home["mine"]), json={"allInSeries": False})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == "This invite expired. Nothing was booked or charged."
    assert tapped.json()["error"]["details"]["reason"] == "offer_expired"


async def test_blocked_invite_stays_silent(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Blocked", ["cash"])
    [booking_id] = await _invited(home["offering"])
    async with tx() as t:
        await end_everything_between(t, home["parent"]["userId"], home["teacher"]["userId"])
    [b] = await db.db.query("SELECT status, invite_end_reason AS r FROM bookings WHERE id = $1", [booking_id])
    assert (b["status"], b["r"]) == ("expired", "block")
    tapped = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=_once(home["mine"]), json={"allInSeries": False})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == "This invite was already answered."


async def test_timed_out_decline_says_expired(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Late Decline", ["cash"])
    [booking_id] = await _invited(home["offering"])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    assert await expire_holds(db.db) == 1
    tapped = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=_once(home["mine"]), json={"allInSeries": False})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == "This invite expired. Nothing was booked or charged."
    assert tapped.json()["error"]["details"]["reason"] == "offer_expired"


async def test_unexpired_cleanup_accept_says_expired(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya No Cleanup", ["cash"])
    [booking_id] = await _invited(home["offering"])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    tapped = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=_once(home["mine"]), json={"allInSeries": False})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == "This invite expired. Nothing was booked or charged."


async def test_remind_expired_invite_says_expired(api: httpx.AsyncClient) -> None:
    home = await _setup(api, "Maya Reminded", ["cash"])
    [booking_id] = await _invited(home["offering"])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    tapped = await api.post("/v1/coach/money/reminders", headers=_once(home["coach"]), json={"bookingId": booking_id})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["message"] == "This invite expired. Nothing was booked or charged."
    assert await expire_holds(db.db) == 1
    again = await api.post("/v1/coach/money/reminders", headers=_once(home["coach"]), json={"bookingId": booking_id})
    assert again.status_code == 409, again.text[:300]
    assert again.json()["error"]["message"] == "This invite expired. Nothing was booked or charged."
