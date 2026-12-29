from __future__ import annotations

import re
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import apply_account_status, run_effects, run_payment_jobs
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people


async def _junior_card_series(api: httpx.AsyncClient, methods: list[str] | None = None) -> tuple[dict, dict, dict, dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    await _people.connect_card(api, teacher)
    dave = await world.player("Dave Kim")
    [leo] = await _people.kids(dave, ("Leo Kim",))

    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(dave, prow["code"], leo["id"])
    start = world.in_days(2)
    group = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=methods or ["card"],
        cardTiming="at_booking",
        startDate=start,
        startTime="19:00",
        repeatWeekdays=[world.api_weekday(start)],
        for_player_id=leo["id"],
    )
    [booking] = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 AND b.status = 'invited' ORDER BY s.starts_at LIMIT 1",
        [group["offering"]["id"]],
    )
    made = {"offering": group["offering"], "sessionsCreated": group["sessionsCreated"], "booking": booking}
    return teacher, coach, dave, leo, made


async def set_payouts(teacher: dict, on: bool) -> None:
    [row] = await _db.db.query("SELECT stripe_account_id AS a FROM providers WHERE id = $1", [teacher["providerId"]])
    await apply_account_status(_db.db, row["a"], on, on)


async def _charging_lesson(api: httpx.AsyncClient, late_fee: bool = False) -> dict:
    teacher, coach, dave, _leo, made = await _junior_card_series(api)
    if late_fee:
        await _db.db.query("UPDATE providers SET cancel_window_hours = 48, late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    mine = await on_the_phone(dave)
    accepted = await api.post(
        f"/v1/bookings/{made['booking']['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True, "method": "card"}
    )
    await _people.pay_checkout(api, accepted.json()["checkoutUrl"])
    booking_id = made["booking"]["id"]
    [session] = await _db.db.query("SELECT session_id AS s FROM bookings WHERE id = $1", [booking_id])
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1", [session["s"]])
    await set_payouts(teacher, False)
    await run_effects(_db.db, await charge_day_before(_db.db))
    [row] = await _db.db.query("SELECT payment_status AS p FROM bookings WHERE id = $1", [booking_id])
    assert row["p"] == "charging"
    return {"teacher": teacher, "coach": coach, "dave": dave, "mine": mine, "made": made, "bid": booking_id, "session": session["s"]}


async def _charged(booking_id: str) -> int:
    [row] = await _db.db.query(
        "SELECT COALESCE(sum(amount_cents - refund_requested_cents), 0)::int AS n FROM payments "
        "WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded') AND purpose <> 'card_setup'",
        [booking_id],
    )
    return row["n"]


async def test_late_cancel_while_pending_leaves_fee_owed(api: httpx.AsyncClient) -> None:
    env = await _charging_lesson(api, late_fee=True)
    assert (await api.post(f"/v1/bookings/{env['bid']}/cancel", headers={**env["mine"], "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    await set_payouts(env["teacher"], True)
    await run_payment_jobs(_db.db)
    assert await _charged(env["bid"]) == 0
    [row] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [env["bid"]])
    assert row["status"] == "late_cancelled"
    [owed] = await _db.db.query("SELECT balance_due_cents AS b FROM bookings WHERE id = $1", [env["bid"]])
    assert owed["b"] == 4500
    pays = await _db.db.query("SELECT purpose, status FROM payments WHERE booking_id = $1 AND purpose <> 'card_setup' ORDER BY created_at", [env["bid"]])
    assert [(p["purpose"], p["status"]) for p in pays] == [("booking", "canceled")]


async def test_attended_while_pending_charges_once(api: httpx.AsyncClient) -> None:
    env = await _charging_lesson(api)
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() WHERE id = $1", [env["session"]])
    attended = await api.put(
        f"/v1/coach/bookings/{env['bid']}/attendance", headers={**env["coach"], "Idempotency-Key": uuid4().hex}, json={"outcome": "attended"}
    )
    assert attended.status_code == 200, attended.text[:300]
    await set_payouts(env["teacher"], True)
    await run_payment_jobs(_db.db)
    assert await _charged(env["bid"]) == 9000
    assert len(await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [env["bid"]])) == 1


async def test_coach_cancel_or_stop_while_pending_charges_nothing(api: httpx.AsyncClient) -> None:
    env = await _charging_lesson(api)
    cancelled = await api.post(
        f"/v1/coach/sessions/{env['session']}/cancel", headers={**env["coach"], "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    await set_payouts(env["teacher"], True)
    await run_payment_jobs(_db.db)
    assert await _charged(env["bid"]) == 0
    env2 = await _charging_lesson(api)
    archived = await api.post(
        f"/v1/coach/offerings/{env2['made']['offering']['id']}/stop",
        headers={**env2["coach"], "Idempotency-Key": uuid4().hex},
        json={"cancelBooked": True},
    )
    assert archived.status_code == 200, archived.text[:300]
    await set_payouts(env2["teacher"], True)
    await run_payment_jobs(_db.db)
    assert await _charged(env2["bid"]) == 0


async def test_confirm_charges_family_card_needed_and_stop(api: httpx.AsyncClient) -> None:
    _t1, _c1, dave1, _l1, made1 = await _junior_card_series(api)
    mine1 = await on_the_phone(dave1)
    other = await api.post(
        f"/v1/bookings/{made1['booking']['id']}/accept-invite", headers={**mine1, "Idempotency-Key": uuid4().hex}, json={"allInSeries": False, "method": "card"}
    )
    await _people.pay_checkout(api, other.json()["checkoutUrl"])
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() + interval '10 hours', ends_at = now() + interval '11 hours' "
        "WHERE id = (SELECT session_id FROM bookings WHERE id = $1)",
        [made1["booking"]["id"]],
    )
    teacher2, _c2, dave2, _l2, made2 = await _junior_card_series(api, ["card", "cash"])
    assert teacher2["providerId"] != _t1["providerId"]
    mine2 = await on_the_phone(dave2)
    await api.post(
        f"/v1/bookings/{made2['booking']['id']}/accept-invite", headers={**mine2, "Idempotency-Key": uuid4().hex}, json={"allInSeries": False, "method": "cash"}
    )
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [made1["booking"]["id"]]) == []
    await _db.db.query("DELETE FROM payment_methods WHERE user_id = $1", [dave1["userId"]])
    await run_effects(_db.db, await charge_day_before(_db.db))
    [to_dave] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.card_needed'", [dave1["userId"]])
    assert re.match(r"^Add a card for Leo’s lesson on .+ at [0-9:]+ [AP]M, or pay Alex another way\.$", to_dave["body"]), to_dave["body"]
    [to_coach] = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'payment.card_needed'", [_t1["userId"]])
    assert re.match(r"^Dave Kim has no card saved for Leo’s lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\.$", to_coach["title"]), to_coach["title"]
    preview = await api.get(f"/v1/coach/offerings/{made2['offering']['id']}/stop-preview", headers=_c2)
    assert preview.status_code == 200, preview.text[:300]
    assert preview.json()["keepLabel"] == "Stop, keep the booked one"
    archived = await api.post(
        f"/v1/coach/offerings/{made2['offering']['id']}/stop", headers={**_c2, "Idempotency-Key": uuid4().hex}, json={"cancelBooked": False}
    )
    assert archived.status_code == 200, archived.text[:300]
    left = await _db.db.query("SELECT id, status FROM bookings WHERE offering_id = $1", [made2["offering"]["id"]])
    assert len([r for r in left if r["status"] == "invited"]) == 0
    assert len([r for r in left if r["status"] == "confirmed"]) == 1
    [withdrawn] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'session.cancelled'", [dave2["userId"]])
    assert re.match(r"^The [0-9]+ invitations for .+ are withdrawn\. Leo’s [A-Z][a-z]{2} [0-9]{1,2} lesson stays booked\.$", withdrawn["body"]), withdrawn[
        "body"
    ]
    closed = next(r for r in left if r["status"] == "cancelled")
    headline = await api.get(f"/v1/bookings/{closed['id']}", headers=mine2)
    assert re.match(r"^[A-Z][a-z]+ withdrew this invitation\.$", headline.json()["headline"]["title"]), headline.json()["headline"]["title"]
    _t3, coach3, dave3, _l3, made3 = await _junior_series_cash(api)
    stop_only = await api.get(f"/v1/coach/offerings/{made3['offering']['id']}/stop-preview", headers=coach3)
    assert stop_only.json()["cancelLabel"] == "Withdraw them and stop"
    assert stop_only.json()["keepLabel"] is None
    await _db.db.query("UPDATE offerings SET status = 'archived' WHERE id = $1", [made3["offering"]["id"]])
    mine3 = await on_the_phone(dave3)
    shut = await api.post(f"/v1/bookings/{made3['booking']['id']}/accept-invite", headers={**mine3, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    assert shut.status_code in (400, 409), shut.text[:300]
    assert shut.json()["error"]["message"] == "This series has stopped, so this invite is closed."


async def _junior_series_cash(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    dave = await world.player("Dave Kim")
    [leo] = await _people.kids(dave, ("Leo Kim",))

    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(dave, prow["code"], leo["id"])
    start = world.in_days(2)
    group = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        startDate=start,
        startTime="19:00",
        repeatWeekdays=[world.api_weekday(start)],
        for_player_id=leo["id"],
    )
    [booking] = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 AND b.status = 'invited' ORDER BY s.starts_at LIMIT 1",
        [group["offering"]["id"]],
    )
    made = {"offering": group["offering"], "sessionsCreated": group["sessionsCreated"], "booking": booking}
    return teacher, coach, dave, leo, made
