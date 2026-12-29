from __future__ import annotations

import re
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as _people

DAY_NAMES = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]


def _day_name(start_date: str) -> str:
    return DAY_NAMES[world.api_weekday(start_date)]


async def _student_series(
    api: httpx.AsyncClient, methods: list[str], card_timing: str | None = None, start_in_days: int = 2
) -> tuple[dict, dict, dict, dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    if "card" in methods:
        await _people.connect_card(api, teacher)
    if "venmo" in methods:
        await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Kim")
    [leo] = await _people.kids(dave, ("Leo Kim",))

    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(dave, prow["code"], leo["id"])
    start = world.in_days(start_in_days)
    group = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=methods,
        **({"cardTiming": card_timing} if card_timing else {}),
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


async def _detail(api: httpx.AsyncClient, headers: dict, bid: str) -> dict:
    detail = await api.get(f"/v1/bookings/{bid}", headers=headers)
    assert detail.status_code == 200, detail.text[:300]
    return detail.json()


async def test_confirm_all_second_call_reports_answered(api: httpx.AsyncClient) -> None:
    _teacher, _coach, dave, _leo, made = await _student_series(api, ["cash"])
    mine = await on_the_phone(dave)
    n = made["sessionsCreated"]
    detail = await _detail(api, mine, made["booking"]["id"])
    assert detail["headline"]["title"] == "Alex Rivera added Leo"
    assert detail["confirmAll"]["count"] == n
    assert detail["confirmAll"]["allLabel"] == f"Confirm all {n} lessons"
    assert re.match(r"^Confirm [A-Z][a-z]{2} \d{1,2} only$", detail["confirmAll"]["oneLabel"])
    [note] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.invited'", [dave["userId"]])
    assert note["body"] == f"$90 each. Confirm all {n} lessons."
    first = await api.post(
        f"/v1/bookings/{made['booking']['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True, "method": "cash"}
    )
    assert (first.json()["confirmed"], first.json()["checkoutUrl"]) == (n, None)
    again = await api.post(
        f"/v1/bookings/{made['booking']['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True, "method": "cash"}
    )
    assert again.status_code == 409, again.text[:300]
    assert again.json()["error"]["message"] == "This invite was already answered."
    assert await _db.db.query("SELECT 1 FROM bookings WHERE offering_id = $1 AND status = 'invited'", [made["offering"]["id"]]) == []


async def test_invite_open_before_pay_chosen_series_and_once(api: httpx.AsyncClient) -> None:
    teacher, coach, dave, leo, made = await _student_series(api, ["cash", "venmo", "card"], "at_booking")
    detail = await _detail(api, await on_the_phone(dave), made["booking"]["id"])
    assert detail["booking"]["payMethod"] is None
    assert detail["confirmAll"]["count"] == made["sessionsCreated"]
    group = await world.lesson(
        teacher,
        kind="private",
        title="One-time lesson",
        capacity=1,
        priceCents=9000,
        methods=["cash", "venmo", "card"],
        cardTiming="at_booking",
        startDate=world.in_days(3),
        startTime="08:00",
        allowOverlap=True,
        for_player_id=leo["id"],
    )
    [one] = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1", [group["offering"]["id"]]
    )
    single = await _detail(api, await on_the_phone(dave), one["id"])
    assert single["booking"]["status"] == "invited"
    assert single["confirmAll"] is None
    assert coach


async def test_venmo_confirm_all_notifies_once(api: httpx.AsyncClient) -> None:
    teacher, coach, dave, _leo, made = await _student_series(api, ["cash", "venmo", "card"], "at_booking")
    mine = await on_the_phone(dave)
    n = made["sessionsCreated"]
    day = _day_name(world.in_days(2))
    detail = await _detail(api, mine, made["booking"]["id"])
    assert detail["invite"]["preferredMethod"] is None
    assert detail["invite"]["payTitle"] == "How will you pay?"
    assert [[o["method"], o["cardTiming"]] for o in detail["invite"]["payOptions"]] == [["card", "day_before"], ["venmo", None], ["cash", None]]
    assert refusal(
        await api.post(f"/v1/bookings/{made['booking']['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True})
    )[1] in ("bad_request", "conflict")
    accepted = await api.post(
        f"/v1/bookings/{made['booking']['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True, "method": "venmo"}
    )
    assert (accepted.json()["confirmed"], accepted.json()["checkoutUrl"]) == (n, None)
    told = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.new'", [teacher["userId"]])
    assert len(told) == 1
    [summary] = [x for x in told if x["title"].startswith(f"Leo Kim confirmed {n} private lessons ({day}, ")]
    assert summary["body"] == "Private lesson"
    booked = await _detail(api, mine, made["booking"]["id"])
    assert booked["invite"] is None
    assert booked["seriesWaiting"] is None
    assert booked["howToPay"]["method"] == "venmo"
    assert booked["summaryText"].startswith(f"{n} lessons booked · {day}, ")
    assert booked["summaryText"].endswith(" · $90 each. Pay Alex by Venmo before each lesson.")
    _t2, _c2, dave2, _leo2, made2 = await _student_series(api, ["venmo", "cash"])
    mine2 = await on_the_phone(dave2)
    pick = await _detail(api, mine2, made2["booking"]["id"])
    assert pick["invite"]["preferredMethod"] is None
    assert (
        await api.post(
            f"/v1/bookings/{made2['booking']['id']}/accept-invite",
            headers={**mine2, "Idempotency-Key": uuid4().hex},
            json={"allInSeries": False, "method": "cash"},
        )
    ).status_code == 200
    after = await _detail(api, mine2, made2["booking"]["id"])
    assert after["seriesWaiting"]["text"] == f"{made2['sessionsCreated'] - 1} more lessons are waiting for you to confirm"
    assert after["seriesWaiting"]["nextLabel"] == "Confirm the next lesson"
    assert after["seriesWaiting"]["nextToken"]
    nxt = await _detail(api, mine2, after["seriesWaiting"]["nextBookingId"])
    assert nxt["invite"]["preferredMethod"] == "cash"
    assert coach


async def test_series_line_and_cancel_all_state_money(api: httpx.AsyncClient) -> None:
    teacher, _coach, dave, leo, made = await _student_series(api, ["venmo", "cash"])
    mine = await on_the_phone(dave)
    n = made["sessionsCreated"]
    day = _day_name(world.in_days(2))
    detail = await _detail(api, mine, made["booking"]["id"])
    assert detail["invite"]["seriesText"].startswith(f"{day}, ")
    assert detail["invite"]["seriesText"].endswith(f" · {n} lessons · $90 each")
    assert (
        await api.post(
            f"/v1/bookings/{made['booking']['id']}/accept-invite",
            headers={**mine, "Idempotency-Key": uuid4().hex},
            json={"allInSeries": True, "method": "venmo"},
        )
    ).status_code == 200
    told = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.new'", [teacher["userId"]])
    [summary] = [x for x in told if x["title"].endswith(") · paying by Venmo.")]
    assert summary["title"].startswith(f"Leo Kim confirmed {n} private lessons (")
    booked = await _detail(api, mine, made["booking"]["id"])
    assert booked["priceText"] == "$90 · Venmo"
    assert re.match(r"^Cancel [A-Z][a-z]{2} [0-9]{1,2}$", booked["cancelLabel"])
    assert booked["cancelAll"]["label"] == f"Cancel all {n} lessons"
    assert booked["cancelAll"]["count"] == n
    assert booked["cancelAll"]["confirm"] == f"Cancel all {n} lessons? Nothing was paid, so there’s nothing to refund. Alex will be told."
    [per] = booked["cancelAll"]["perPlayer"]
    assert per["playerIds"] == [leo["id"]]
    assert per["label"] == f"Cancel all {n} of Leo’s lessons"
    assert per["confirm"].count("Nothing was paid, so there’s nothing to refund.") == n
    done = await api.post(f"/v1/bookings/{made['booking']['id']}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True})
    assert done.json()["summary"].startswith(f"All {n} lessons cancelled (")
    assert (await _detail(api, mine, made["booking"]["id"]))["headline"]["title"] == done.json()["summary"]
    [to_dave] = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.cancelled'", [dave["userId"]])
    assert to_dave["title"].startswith(f"You cancelled Leo’s {n} ")
    assert to_dave["body"] == "No charge."
    [to_coach] = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.cancelled'", [teacher["userId"]])
    assert to_coach["title"].startswith(f"Leo Kim cancelled {n} private lessons (")
    assert await _db.db.query("SELECT 1 FROM bookings WHERE offering_id = $1 AND status = 'confirmed'", [made["offering"]["id"]]) == []


async def test_weekly_card_saves_then_charges_day_before(api: httpx.AsyncClient) -> None:
    _teacher, team, dave, _leo, made = await _student_series(api, ["card"], "at_booking")
    mine = await on_the_phone(dave)
    n = made["sessionsCreated"]
    detail = await _detail(api, mine, made["booking"]["id"])
    assert detail["confirmAll"]["count"] == n
    assert [[o["method"], o["cardTiming"]] for o in detail["invite"]["payOptions"]] == [["card", "day_before"]]
    accepted = await api.post(
        f"/v1/bookings/{made['booking']['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True, "method": "card"}
    )
    assert accepted.json()["confirmed"] == 0
    await _people.pay_checkout(api, accepted.json()["checkoutUrl"])
    rows = await _db.db.query(
        "SELECT b.id, b.status, b.card_timing AS t, b.payment_status AS p FROM bookings b "
        "JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at",
        [made["offering"]["id"]],
    )
    assert all((r["status"], r["t"], r["p"]) == ("confirmed", "day_before", "due") for r in rows)
    assert await _db.db.query("SELECT 1 FROM payments WHERE purpose = 'booking' AND booking_id = ANY($1)", [[r["id"] for r in rows]]) == []
    booked = await _detail(api, mine, made["booking"]["id"])
    assert booked["summaryText"].endswith(" · $90 each. Your card is charged $93 ($90 + $3 card fee) the day before each lesson.")
    [first_session] = await _db.db.query("SELECT session_id AS s FROM bookings WHERE id = $1", [rows[0]["id"]])
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1", [first_session["s"]])
    await run_effects(_db.db, await charge_day_before(_db.db))
    await run_effects(_db.db, await charge_day_before(_db.db))
    await run_effects(_db.db, await charge_day_before(_db.db))
    charges = await _db.db.query(
        "SELECT amount_cents AS a, processing_fee_cents AS f, status FROM payments WHERE purpose = 'booking' AND ($1::text IS NULL OR booking_id = $1)",
        [rows[0]["id"]],
    )
    assert [(c["a"], c["status"]) for c in charges] == [(9000, "succeeded")]
    assert len(await _db.db.query("SELECT 1 FROM payments WHERE purpose = 'booking'")) == 1
    [pay] = await _db.db.query("SELECT payment_status AS p FROM bookings WHERE id = $1", [rows[0]["id"]])
    assert pay["p"] == "paid"
    assert (
        await api.post(f"/v1/coach/sessions/{first_session['s']}/cancel", headers={**team, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"})
    ).status_code == 200
    [refund] = await _db.db.query(
        "SELECT refund_requested_cents AS r, processing_fee_cents AS f, fee_refund_requested_cents AS b "
        "FROM payments WHERE booking_id = $1 AND purpose = 'booking'",
        [rows[0]["id"]],
    )
    assert refund["r"] == 9000
    assert refund["b"] == refund["f"]
    assert (await api.post(f"/v1/bookings/{rows[1]['id']}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert await _db.db.query("SELECT 1 FROM payments WHERE purpose = 'booking' AND booking_id = $1", [rows[1]["id"]]) == []
    [st] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [rows[1]["id"]])
    assert st["status"] == "cancelled"


async def test_soon_lesson_charged_decline_and_late_cancel(api: httpx.AsyncClient) -> None:
    teacher, team, dave, leo, made = await _student_series(api, ["card"], "at_booking")
    mine = await on_the_phone(dave)
    first = await api.post(
        f"/v1/bookings/{made['booking']['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": False, "method": "card"}
    )
    await _people.pay_checkout(api, first.json()["checkoutUrl"])
    start = world.in_days(4)
    group = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["card"],
        cardTiming="at_booking",
        startDate=start,
        startTime="19:00",
        repeatWeekdays=[world.api_weekday(start)],
        allowOverlap=True,
        for_player_id=leo["id"],
    )
    [soon] = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1", [group["offering"]["id"]]
    )
    [soon_session] = await _db.db.query("SELECT session_id AS s FROM bookings WHERE id = $1", [soon["id"]])
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours' WHERE id = $1", [soon_session["s"]])
    res = await api.post(
        f"/v1/bookings/{soon['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True, "method": "card"}
    )
    assert res.json()["checkoutUrl"] is not None
    await _people.pay_checkout(api, res.json()["checkoutUrl"])
    await run_effects(_db.db, await charge_day_before(_db.db))
    paid = await _db.db.query(
        "SELECT booking_id AS b, status FROM payments WHERE purpose = 'booking' AND booking_id IN (SELECT id FROM bookings WHERE offering_id = $1)",
        [group["offering"]["id"]],
    )
    assert [(p["b"], p["status"]) for p in paid] == [(soon["id"], "succeeded")]
    await _db.db.query("UPDATE providers SET cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    assert (await api.post(f"/v1/bookings/{soon['id']}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    [after] = await _db.db.query("SELECT refund_requested_cents AS r FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [soon["id"]])
    assert after["r"] == 4500
    [nxt] = await _db.db.query(
        "SELECT b.id, b.session_id AS s FROM bookings b JOIN sessions s ON s.id = b.session_id "
        "WHERE b.offering_id = $1 AND b.status = 'confirmed' ORDER BY s.starts_at LIMIT 1",
        [group["offering"]["id"]],
    )
    await _db.db.query("UPDATE payment_methods SET id = id || '_declined' WHERE user_id = $1", [dave["userId"]])
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '10 hours', ends_at = now() + interval '11 hours' WHERE id = $1", [nxt["s"]])
    await run_effects(_db.db, await charge_day_before(_db.db))
    [pay] = await _db.db.query("SELECT payment_status AS p FROM bookings WHERE id = $1", [nxt["id"]])
    assert pay["p"] == "failed"
    [to_dave] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.failed'", [dave["userId"]])
    assert re.match(
        r"^Your card was declined for Leo’s lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2} at [0-9:]+ [AP]M\. Update your card or pay Alex another way\.$",
        to_dave["body"],
    )
    [to_coach] = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'payment.failed'", [teacher["userId"]])
    assert re.match(r"^Dave Kim’s card was declined for Leo’s lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\.$", to_coach["title"])
    summary = await api.get("/v1/coach/money/summary", headers=team)
    assert nxt["id"] in [o["bookingId"] for o in summary.json()["owed"]]


async def test_invited_child_booking_shows_when_and_price_to_parent(api: httpx.AsyncClient) -> None:
    _teacher, _coach, dave, _leo, made = await _student_series(api, ["cash"])
    mine = await on_the_phone(dave)
    detail = await _detail(api, mine, made["booking"]["id"])
    assert detail["booking"]["status"] == "invited"
    assert detail["booking"]["priceCents"] == 9000
    assert detail["booking"]["bookedByUserId"] == dave["userId"]
    [session] = await _db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [detail["session"]["id"]])
    assert detail["session"]["startsAt"] == session["starts_at"].strftime("%Y-%m-%dT%H:%M:%S.000Z")
    [note] = await _db.db.query("SELECT user_id, body FROM notifications WHERE kind = 'booking.invited' AND user_id = $1", [dave["userId"]])
    assert note["user_id"] == dave["userId"]
    assert "$90" in note["body"]
