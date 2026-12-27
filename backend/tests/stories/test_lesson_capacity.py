import asyncio
import re
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


def _once(headers: dict[str, str]) -> dict[str, str]:
    return {**headers, "Idempotency-Key": uuid4().hex}


async def _class(teacher: dict, capacity: int, methods: list[str], price_cents: int = 500) -> str:
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=capacity,
        priceCents=price_cents,
        methods=methods,
        audience="adults",
        startDate=world.in_days(1),
        startTime="10:00",
        durationMinutes=60,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return row["id"]


async def _player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


async def _book(api: httpx.AsyncClient, headers: dict[str, str], session_id: str, player_id: str, method: str) -> dict:
    made = await api.post("/v1/bookings", headers=_once(headers), json={"sessionId": session_id, "playerIds": [player_id], "method": method})
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def _seats(session_id: str) -> tuple[int, int]:
    [row] = await db.db.query(
        "SELECT (SELECT count(*)::int FROM bookings WHERE session_id = $1 AND status IN ('held','invited','confirmed','offered','attended','no_show')) AS n,"
        " (SELECT capacity FROM sessions WHERE id = $1) AS cap",
        [session_id],
    )
    return row["n"], row["cap"]


async def test_expired_lesson_pay_into_full_session_is_refunded(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [teacher["providerId"]])
    session_id = await _class(teacher, 1, ["card", "cash"])
    eve = await world.player("Eve Parent")
    eve_made = await _book(api, await on_the_phone(eve), session_id, await _player_id(eve["userId"]), "card")
    assert eve_made["booking"]["status"] == "held"
    payment = re.search(r"id=(pay_[0-9a-f]+)", eve_made["checkoutUrl"]).group(1)
    await db.db.query("UPDATE bookings SET status = 'expired', hold_expires_at = NULL WHERE id = $1", [eve_made["booking"]["id"]])
    dave = await world.player("Dave Parent")
    dave_made = await _book(api, await on_the_phone(dave), session_id, await _player_id(dave["userId"]), "cash")
    assert dave_made["booking"]["status"] == "confirmed"
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    [eve_row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [eve_made["booking"]["id"]])
    assert eve_row["status"] == "expired"
    [released] = await db.db.query("SELECT status FROM payments WHERE id = $1", [payment])
    assert released["status"] == "canceled"
    taken, cap = await _seats(session_id)
    assert taken <= cap == 1


async def test_held_lesson_pay_refused_when_full_is_refunded(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [teacher["providerId"]])
    session_id = await _class(teacher, 2, ["card"])
    dave = await world.player("Dave Parent")
    eve = await world.player("Eve Parent")
    dave_made = await _book(api, await on_the_phone(dave), session_id, await _player_id(dave["userId"]), "card")
    eve_made = await _book(api, await on_the_phone(eve), session_id, await _player_id(eve["userId"]), "card")
    assert dave_made["booking"]["status"] == "held" and eve_made["booking"]["status"] == "held"
    await db.db.query("UPDATE sessions SET capacity = 1 WHERE id = $1", [session_id])
    eve_pay = re.search(r"id=(pay_[0-9a-f]+)", eve_made["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": eve_pay})
    assert done.is_success, done.text[:300]
    [eve_row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [eve_made["booking"]["id"]])
    assert eve_row["status"] == "waitlisted"
    [back] = await db.db.query("SELECT refund_requested_cents AS req, amount_cents AS amount FROM payments WHERE id = $1", [eve_pay])
    assert back["req"] == back["amount"] > 0
    dave_page = await api.post(f"/v1/bookings/{dave_made['booking']['id']}/checkout", headers=keyed(await on_the_phone(dave)))
    assert dave_page.is_success, dave_page.text[:300]
    dave_pay = re.search(r"id=(pay_[0-9a-f]+)", dave_page.json()["checkoutUrl"]).group(1)
    won = await api.post("/api/dev/simulate", json={"action": "checkout", "id": dave_pay})
    assert won.is_success, won.text[:300]
    [dave_row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [dave_made["booking"]["id"]])
    assert dave_row["status"] == "confirmed"
    taken, cap = await _seats(session_id)
    assert taken <= cap == 1


async def test_two_paying_at_once_for_last_lesson_spot(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [teacher["providerId"]])
    session_id = await _class(teacher, 1, ["card", "cash"])
    eve = await world.player("Eve Parent")
    eve_made = await _book(api, await on_the_phone(eve), session_id, await _player_id(eve["userId"]), "card")
    payment = re.search(r"id=(pay_[0-9a-f]+)", eve_made["checkoutUrl"]).group(1)
    await db.db.query("UPDATE bookings SET status = 'expired', hold_expires_at = NULL WHERE id = $1", [eve_made["booking"]["id"]])
    dave = await world.player("Dave Parent")
    dave_headers = await on_the_phone(dave)
    dave_player = await _player_id(dave["userId"])
    one, two = await asyncio.gather(
        api.post("/v1/bookings", headers=_once(dave_headers), json={"sessionId": session_id, "playerIds": [dave_player], "method": "cash"}),
        api.post("/api/dev/simulate", json={"action": "checkout", "id": payment}),
    )
    assert one.status_code == 201 and two.is_success, (one.text[:200], two.text[:200])
    taken, cap = await _seats(session_id)
    assert taken <= cap == 1
    [eve_row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [eve_made["booking"]["id"]])
    [dave_row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [one.json()["booking"]["id"]])
    if eve_row["status"] == "confirmed":
        assert dave_row["status"] == "waitlisted"
    else:
        assert (eve_row["status"], dave_row["status"]) == ("expired", "confirmed")
        [released] = await db.db.query("SELECT status FROM payments WHERE id = $1", [payment])
        assert released["status"] == "canceled"


async def test_confirmed_lesson_pays_open_bill_at_full_session(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [teacher["providerId"]])
    session_id = await _class(teacher, 1, ["card", "cash"])
    dave = await world.player("Dave Parent")
    dave_made = await _book(api, await on_the_phone(dave), session_id, await _player_id(dave["userId"]), "cash")
    assert dave_made["booking"]["status"] == "confirmed"
    dave_headers = await on_the_phone(dave)
    link = await api.post(f"/v1/bookings/{dave_made['booking']['id']}/pay-balance", headers=keyed(dave_headers))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    [row] = await db.db.query("SELECT status, payment_status AS pay FROM bookings WHERE id = $1", [dave_made["booking"]["id"]])
    assert (row["status"], row["pay"]) == ("confirmed", "paid")
    taken, cap = await _seats(session_id)
    assert taken <= cap == 1


async def test_confirmed_card_due_pays_bill_at_full_session(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [teacher["providerId"]],
    )
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=1,
        priceCents=2000,
        methods=["card"],
        cardTiming="day_before",
        audience="adults",
        startDate=world.in_days(3),
        startTime="10:00",
        durationMinutes=60,
    )
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    session_id = session["id"]
    dave = await world.player("Dave Parent")
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_carddue_dave', $1, 'dev', 'visa', '4242', true)",
        [dave["userId"]],
    )
    dave_booking = await world.booked(dave, session_id, method="card")
    assert dave_booking["booking"]["status"] == "confirmed"
    dave_headers = await on_the_phone(dave)
    link = await api.post(f"/v1/bookings/{dave_booking['booking']['id']}/pay-balance", headers=keyed(dave_headers))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    [paid] = await db.db.query("SELECT status, payment_status AS pay FROM bookings WHERE id = $1", [dave_booking["booking"]["id"]])
    assert (paid["status"], paid["pay"]) == ("confirmed", "paid")
    taken, cap = await _seats(session_id)
    assert taken <= cap == 1
