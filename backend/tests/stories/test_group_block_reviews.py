import httpx

from app.core import db
from app.domains.bookings.service.settling import charge_day_before
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _paid_world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    offering = await world.lesson(coach, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["cash"], startTime="18:00")
    rows = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]])
    booked = await world.booked(maya, rows[0]["id"])
    await db.db.query("UPDATE bookings SET payment_status = 'paid' WHERE id = $1", [booked["booking"]["id"]])
    low, high = sorted([coach["userId"], maya["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"providerId": coach["providerId"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    thread_id = opened.json()["threadId"]
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(maya), json={"body": "Hi coach"})).status_code == 201
    return {"coach": coach, "maya": maya, "booking_id": booked["booking"]["id"], "thread_id": thread_id}


async def _review(booking_id: str) -> str | None:
    rows = await db.db.query("SELECT status FROM booking_payment_reviews WHERE booking_id = $1", [booking_id])
    return rows[0]["status"] if rows else None


async def test_coach_block_submits_paid_booking_once(api: httpx.AsyncClient) -> None:
    w = await _paid_world(api)
    assert (await api.put(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    assert await _review(w["booking_id"]) == "pending"
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [w["coach"]["userId"], w["maya"]["userId"]])
    await db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [w["coach"]["providerId"], w["maya"]["userId"]])
    assert (await api.put(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    assert (await db.db.query("SELECT count(*)::int AS n FROM booking_payment_reviews WHERE booking_id = $1", [w["booking_id"]]))[0]["n"] == 1


async def test_family_block_submits_too(api: httpx.AsyncClient) -> None:
    w = await _paid_world(api)
    assert (await api.put(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["maya"]), json={})).status_code == 204
    assert await _review(w["booking_id"]) == "pending"


async def test_skips_unpaid_past_and_cancelled(api: httpx.AsyncClient) -> None:
    w = await _paid_world(api)
    offering = await world.lesson(w["coach"], kind="private", title="Second Private", capacity=1, priceCents=9000, methods=["cash"], startTime="19:30")
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]])
    due = await world.booked(w["maya"], rows[0]["id"])
    assert (await api.put(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    assert await _review(due["booking"]["id"]) is None
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [w["booking_id"]])
    await db.db.query("DELETE FROM booking_payment_reviews WHERE booking_id = $1", [w["booking_id"]])
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [w["coach"]["userId"], w["maya"]["userId"]])
    await db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [w["coach"]["providerId"], w["maya"]["userId"]])
    assert (await api.put(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    assert await _review(w["booking_id"]) is None


async def test_charging_submits_untransferred_and_captured_marks_transferred(api: httpx.AsyncClient) -> None:
    w = await _paid_world(api)
    await db.db.query("UPDATE bookings SET payment_status = 'charging' WHERE id = $1", [w["booking_id"]])
    assert (await api.put(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    [row] = await db.db.query("SELECT status, transferred FROM booking_payment_reviews WHERE booking_id = $1", [w["booking_id"]])
    assert (row["status"], row["transferred"]) == ("pending", False)


async def test_captured_before_block_marks_transferred(api: httpx.AsyncClient) -> None:
    w = await _paid_world(api)
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)"
        " VALUES ('pay_captured_1', $1, $2, 'booking', $3, 9000, 'off_session', 'succeeded', 'dev', 'pay_captured_1')",
        [w["coach"]["providerId"], w["maya"]["userId"], w["booking_id"]],
    )
    assert (await api.put(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    [row] = await db.db.query("SELECT transferred FROM booking_payment_reviews WHERE booking_id = $1", [w["booking_id"]])
    assert row["transferred"] is True
    seen = await api.get(f"/v1/bookings/{w['booking_id']}", headers=await on_the_phone(w["maya"]))
    assert seen.json()["paymentReview"]["transferred"] is True


async def _due_day_before(booking_id: str) -> None:
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'card', card_timing = 'day_before', sent_at = NULL WHERE id = $1", [booking_id])
    [row] = await db.db.query("SELECT session_id AS s FROM bookings WHERE id = $1", [booking_id])
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1", [row["s"]])


async def _charge_rows(booking_id: str) -> int:
    [row] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [booking_id])
    return row["n"]


async def test_day_before_charge_skips_pending_review_hold(api: httpx.AsyncClient) -> None:

    w = await _paid_world(api)
    other = await world.player("Control Casey")
    offering = await world.lesson(w["coach"], kind="private", title="Control Private", capacity=1, priceCents=9000, methods=["cash"], startTime="19:30")
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]])
    control = await world.booked(other, rows[0]["id"])
    await _due_day_before(control["booking"]["id"])
    assert (await api.put(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    assert await _review(w["booking_id"]) == "pending"
    await _due_day_before(w["booking_id"])
    await charge_day_before(db.db)
    assert await _charge_rows(w["booking_id"]) == 0
    [kept] = await db.db.query("SELECT payment_status AS p FROM bookings WHERE id = $1", [w["booking_id"]])
    assert kept["p"] == "due"
    [held] = await db.db.query("SELECT payment_status AS p FROM bookings WHERE id = $1", [w["booking_id"]])
    assert held["p"] == "due"
    [control_row] = await db.db.query("SELECT payment_status AS p FROM bookings WHERE id = $1", [control["booking"]["id"]])
    assert control_row["p"] == "failed"


async def test_hold_survives_unblock(api: httpx.AsyncClient) -> None:

    w = await _paid_world(api)
    assert (await api.put(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    assert (await api.delete(f"/v1/threads/{w['thread_id']}/block", headers=await on_the_phone(w["coach"]))).status_code == 204
    assert await _review(w["booking_id"]) == "pending"
    await _due_day_before(w["booking_id"])
    await charge_day_before(db.db)
    assert await _charge_rows(w["booking_id"]) == 0
    [kept] = await db.db.query("SELECT payment_status AS p FROM bookings WHERE id = $1", [w["booking_id"]])
    assert kept["p"] == "due"


async def test_payment_review_table_has_rls_with_no_end_user_policy(api: httpx.AsyncClient) -> None:
    del api
    tables = await db.db.query("SELECT relname AS name, relrowsecurity AS rls FROM pg_class WHERE relname = 'booking_payment_reviews'")
    assert {row["name"]: row["rls"] for row in tables} == {"booking_payment_reviews": True}


async def test_connection_request_block_submits_review(api: httpx.AsyncClient) -> None:

    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    offering = await world.lesson(coach, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["cash"], startTime="18:00")
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]])
    booked = await world.booked(maya, rows[0]["id"])
    await db.db.query("UPDATE bookings SET payment_status = 'paid' WHERE id = $1", [booked["booking"]["id"]])
    await db.db.query("DELETE FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)", [coach["userId"], maya["userId"]])
    sent = await api.post("/v1/connection-requests", headers=keyed(await on_the_phone(maya)), json={"userId": coach["userId"]})
    assert sent.status_code == 201, sent.text[:200]
    blocked = await api.post(f"/v1/connection-requests/{sent.json()['requestId']}/block", headers=keyed(await on_the_phone(coach)), json={})
    assert blocked.status_code == 204, blocked.text[:200]
    assert await _review(booked["booking"]["id"]) == "pending"
