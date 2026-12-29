from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people

TABLES = ["bookings", "orders", "payments", "outside_receipts", "notifications", "payment_reminders", "players"]


async def _snapshot() -> str:
    return str([await _db.db.query(f"SELECT * FROM {t} ORDER BY {t}::text") for t in TABLES])


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict, str]:
    teacher = await _money.coach(api, card=True)
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [noah["id"]])
    return teacher, await on_the_phone(teacher), dave, await on_the_phone(dave), noah["id"]


async def _lesson(teacher: dict, startDate: str | None = None, **changes) -> str:
    group = await world.lesson(
        teacher,
        title="Private lesson",
        kind="private",
        capacity=1,
        audience="all",
        methods=["card", "venmo"],
        cardTiming="at_booking",
        priceCents=9000,
        startDate=startDate or world.in_days(4),
        **changes,
    )
    return await _people.session_id(group["offering"]["id"])


async def _mine(api: httpx.AsyncClient, headers: dict, scope: str = "upcoming") -> list[dict]:
    seen = await api.get("/v1/bookings", headers=headers, params={"scope": scope})
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["items"]


async def test_booker_guardian_caption_pending_and_settled(api: httpx.AsyncClient) -> None:
    teacher, _coach, _dave, mine, noah = await _world(api)
    pending = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": await _lesson(teacher), "playerIds": [noah], "method": "venmo"}
    )
    [row] = await _mine(api, mine)
    assert (row["id"], row["canShowPayerCardStatus"], (row["orderStatus"] or {}).get("state")) == (pending.json()["booking"]["id"], True, "due")
    settled = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": await _lesson(teacher, startDate=world.in_days(6)), "playerIds": [noah], "method": "card"},
    )
    await _people.pay_checkout(api, settled.json()["checkoutUrl"])
    row = next(r for r in await _mine(api, mine) if r["id"] == settled.json()["booking"]["id"])
    assert (row["paymentStatus"], row["payMethod"], row["orderStatus"], row["canShowPayerCardStatus"]) == ("paid", "card", None, True)


async def test_outside_paid_row_stays_permitted(api: httpx.AsyncClient) -> None:
    teacher, coach, _dave, mine, noah = await _world(api)
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": await _lesson(teacher), "playerIds": [noah], "method": "venmo"}
    )
    booking_id = made.json()["booking"]["id"]
    assert (
        await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    [row] = await _mine(api, mine)
    assert (row["paymentStatus"], row["orderStatus"], row["canShowPayerCardStatus"]) == ("paid_external", None, True)


async def test_guardian_handover_keeps_caption_with_current_guardian(api: httpx.AsyncClient) -> None:
    teacher, _coach, _dave, mine, noah = await _world(api)
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": await _lesson(teacher), "playerIds": [noah], "method": "venmo"}
    )
    booking_id = made.json()["booking"]["id"]
    eve = await world.player("Eve Kim")
    eve_headers = await on_the_phone(eve)
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [booking_id, eve["userId"]])
    assert [(r["id"], r["canShowPayerCardStatus"]) for r in await _mine(api, mine)] == [(booking_id, True)]
    assert [(r["id"], r["canShowPayerCardStatus"]) for r in await _mine(api, eve_headers)] == [(booking_id, True)]
    fay = await world.player("Fay Kim")
    await _db.db.query("UPDATE players SET guardian_user_id = $2 WHERE id = $1", [noah, fay["userId"]])
    assert await _mine(api, mine) == []
    assert [(r["id"], r["canShowPayerCardStatus"]) for r in await _mine(api, await on_the_phone(fay))] == [(booking_id, True)]


async def test_player_row_booked_by_other_is_not_permitted(api: httpx.AsyncClient) -> None:
    teacher, coach, dave, _mine_dave, _noah = await _world(api)
    maya = await world.player("Maya Chen")
    maya_headers = await on_the_phone(maya)
    made = await api.post(
        "/v1/bookings", headers={**maya_headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": await _lesson(teacher), "method": "venmo"}
    )
    booking_id = made.json()["booking"]["id"]
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [booking_id, dave["userId"]])
    dave_headers = await on_the_phone(dave)
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**dave_headers, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    [pending] = await _mine(api, maya_headers)
    assert (pending["canShowPayerCardStatus"], pending["orderStatus"]) == (False, None)
    assert [(r["id"], r["canShowPayerCardStatus"], (r["orderStatus"] or {}).get("label")) for r in await _mine(api, dave_headers)] == [
        (booking_id, True, "You paid $90 · waiting for Alex")
    ]
    assert (
        await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    [settled] = await _mine(api, maya_headers)
    assert (settled["paymentStatus"], settled["canShowPayerCardStatus"], settled["orderStatus"]) == ("paid_external", False, None)
    [done] = await _mine(api, dave_headers)
    assert (done["canShowPayerCardStatus"], done["orderStatus"]) == (True, None)


async def test_stranger_and_provider_get_no_rows(api: httpx.AsyncClient) -> None:
    teacher, coach, _dave, mine, noah = await _world(api)
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": await _lesson(teacher), "playerIds": [noah], "method": "venmo"}
    )
    assert made.status_code == 201
    assert await _mine(api, await on_the_phone(await world.player("Zoe Stranger"))) == []
    assert await _mine(api, coach) == []


async def test_caption_adds_only_boolean_and_reading_writes_nothing(api: httpx.AsyncClient) -> None:
    teacher, _coach, _dave, mine, noah = await _world(api)
    later = await _lesson(teacher, startDate=world.in_days(8))
    sooner = await _lesson(teacher, startDate=world.in_days(3), startTime="07:00")
    for session in (later, sooner):
        made = await api.post(
            "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [noah], "method": "venmo"}
        )
        assert made.status_code == 201, made.text[:300]
    before = await _snapshot()
    rows = await _mine(api, mine)
    assert [r["session"]["id"] for r in rows] == [sooner, later]
    assert all(isinstance(r["canShowPayerCardStatus"], bool) for r in rows)
    assert sorted(rows[0].keys()) == [
        "bookedByUserId",
        "canShowPayerCardStatus",
        "cardTiming",
        "createdAt",
        "feeShareCents",
        "holdExpiresAt",
        "id",
        "inviteGroup",
        "movedByCoach",
        "offerExpiresAt",
        "offeringId",
        "orderId",
        "orderStatus",
        "packagePurchaseId",
        "payMethod",
        "paymentStatus",
        "playerId",
        "playerName",
        "position",
        "priceCents",
        "priceText",
        "processingFeeCents",
        "providerId",
        "session",
        "sessionId",
        "status",
        "waitlistedAt",
    ]
    await _mine(api, mine, scope="past")
    assert await _snapshot() == before
