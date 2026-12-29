from __future__ import annotations

import re
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.students.service.my_coaches import join_coach
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as _people
from tests.stories.money import notes


async def _family(api: httpx.AsyncClient, teacher: dict, coach: dict) -> tuple[dict, str, str]:
    dave = await world.player("Dave Kim")
    [mia, leo] = await _people.kids(dave, ("Mia Kim", "Leo Kim"))

    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(dave, prow["code"], mia["id"])
    return dave, mia["id"], leo["id"]


async def _card_teacher(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    await _people.connect_card(api, teacher)
    return teacher, coach


async def _clinic(teacher: dict, methods: list[str], price: int = 4000, capacity: int = 4, audience: str = "juniors") -> str:
    group = await world.lesson(
        teacher,
        kind="group",
        title="Junior Clinic",
        audience=audience,
        capacity=capacity,
        methods=methods,
        cardTiming="at_booking" if "card" in methods else None,
        priceCents=price,
        startDate=world.in_days(5),
        startTime="18:00",
    )
    [row] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    return row["id"]


async def _book(api: httpx.AsyncClient, mine: dict, session: str, kids: list[str], method: str, req: str) -> dict:
    res = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": req}, json={"sessionId": session, "playerIds": kids, "method": method})
    assert res.status_code == 201, res.text[:300]
    return res.json()


async def _camp(api: httpx.AsyncClient, coach: dict, methods: list[str]) -> tuple[str, str]:
    start = world.in_days(20)
    end = world.in_days(22)
    created = await api.post(
        "/v1/host/events",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "juniors",
            "capacity": 10,
            "ageMin": 8,
            "ageMax": 14,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": methods,
            "options": [{"label": "Whole camp", "priceCents": 24000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    [opt] = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["options"]
    return event_id, opt["id"]


async def test_two_kid_quote_and_order_texts(api: httpx.AsyncClient) -> None:
    teacher, _coach = await _card_teacher(api)
    dave, mia, leo = await _family(api, teacher, _coach)
    mine = await on_the_phone(dave)
    session = await _clinic(teacher, ["card"])
    quote = await api.post("/v1/quotes", headers=mine, json={"sessionId": session, "playerIds": [mia, leo], "method": "card"})
    assert quote.status_code == 200, quote.text[:300]
    assert quote.json()["playersText"] == "Mia and Leo"
    assert [(ln["label"], ln["amountText"]) for ln in quote.json()["lines"]] == [("Mia", "$40"), ("Leo", "$40")]
    assert (quote.json()["feeText"], quote.json()["totalText"], quote.json()["totalCents"]) == ("Card fee $2.70", "$82.70", 8270)
    assert quote.json()["ask"] is None
    booked = await _book(api, mine, session, [mia, leo], "card", "req-card-1")
    assert (booked["order"]["playersText"], booked["order"]["text"]) == ("Mia and Leo", "Mia and Leo · $82.70")
    await _people.pay_checkout(api, booked["checkoutUrl"])
    [note] = await notes(dave["userId"], "booking.confirmed")
    assert note["title"] == "You’re booked: Junior Clinic"
    assert re.match(r"^Mia and Leo · ", note["body"])
    [coach_note] = await notes(teacher["userId"], "booking.new")
    assert coach_note["title"] == "Mia and Leo booked"
    intents = await _db.db.query("SELECT DISTINCT payment_intent_id AS i FROM payments WHERE order_id = $1", [booked["order"]["id"]])
    assert len(intents) == 1


async def test_full_session_refuses_exact_message(api: httpx.AsyncClient) -> None:
    teacher, _coach = await _card_teacher(api)
    dave, mia, leo = await _family(api, teacher, _coach)
    mine = await on_the_phone(dave)
    session = await _clinic(teacher, ["cash"], capacity=1)
    full = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": "req-full-1"}, json={"sessionId": session, "playerIds": [mia, leo], "method": "cash"}
    )
    assert refusal(full) == (409, "conflict", "not_enough_spots"), full.text[:300]
    assert full.json()["error"]["details"]["spotsLeft"] == 1
    assert full.json()["error"]["message"] == "Only 1 spot left, so there isn’t room for everyone you picked."
    assert await _db.db.query("SELECT 1 FROM bookings WHERE session_id = $1", [session]) == []
    assert await _db.db.query("SELECT 1 FROM orders") == []


async def test_unbookable_kid_blocks_both_and_is_named(api: httpx.AsyncClient) -> None:
    teacher, _coach = await _card_teacher(api)
    dave, mia, _leo = await _family(api, teacher, _coach)
    mine = await on_the_phone(dave)
    session = await _clinic(teacher, ["cash"], audience="adults")
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [dave["userId"]])
    mixed = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": "req-mixed-1"},
        json={"sessionId": session, "playerIds": [dave_player["id"], mia], "method": "cash"},
    )
    assert mixed.json()["error"]["message"] == "Mia: This session is for adults.", mixed.text[:300]
    assert await _db.db.query("SELECT 1 FROM bookings WHERE session_id = $1", [session]) == []


async def test_holds_expire_together(api: httpx.AsyncClient) -> None:
    teacher, _coach = await _card_teacher(api)
    dave, mia, leo = await _family(api, teacher, _coach)
    booked = await _book(api, await on_the_phone(dave), await _clinic(teacher, ["card"]), [mia, leo], "card", "req-hold-1")
    await _db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [booked["bookings"][0]["id"]])

    await expire_holds(_db.db)
    rows = await _db.db.query("SELECT status FROM bookings WHERE order_id = $1", [booked["order"]["id"]])
    assert [r["status"] for r in rows] == ["expired", "expired"]


async def test_let_go_frees_both_and_closes_page(api: httpx.AsyncClient) -> None:
    _teacher, coach, dave, _option, booked = await _held_pair(api, "req-letgo-1")
    mine = await on_the_phone(dave)
    page = await api.get(f"/v1/bookings/{booked['bookings'][0]['id']}", headers=mine)
    assert page.json()["hold"]["payLabel"] == "Pay"
    assert page.json()["hold"]["letGoLabel"] == "Let go"
    assert re.match(r"^Pay \$\d+\.\d\d by card to keep Mia and Leo’s spots \(until \d{1,2}:\d{2} [AP]M\)\.$", page.json()["hold"]["text"])
    assert (await api.get(f"/v1/bookings/{booked['bookings'][0]['id']}", headers=coach)).json()["hold"] is None
    stranger = await on_the_phone(await world.player("Sam Okafor"))
    assert (
        await api.post(f"/v1/bookings/{booked['bookings'][0]['id']}/release-checkout", headers={**stranger, "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 404
    letgo = await api.post(f"/v1/bookings/{booked['bookings'][0]['id']}/release-checkout", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert letgo.json() == {"released": True, "message": "Done. The spot is free for someone else."}
    assert [r["status"] for r in await _db.db.query("SELECT status FROM bookings WHERE order_id = $1", [booked["order"]["id"]])] == ["expired", "expired"]
    assert await _db.db.query("SELECT 1 FROM payments WHERE order_id = $1 AND status = 'pending'", [booked["order"]["id"]]) == []
    assert (await api.get(f"/v1/bookings/{booked['bookings'][0]['id']}", headers=mine)).json()["hold"] is None
    assert refusal(
        await api.post(f"/v1/bookings/{booked['bookings'][1]['id']}/release-checkout", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    ) == (409, "conflict", "not_held")


async def test_let_go_camp_frees_both(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_teacher(api)
    dave, mia, leo = await _family(api, teacher, coach)
    mine = await on_the_phone(dave)
    event_id, option_id = await _camp(api, coach, ["card"])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**mine, "Idempotency-Key": "req-letgo-camp"},
        json={"photoConsent": True, "method": "card", "entries": [{"playerId": mia, "optionId": option_id}, {"playerId": leo, "optionId": option_id}]},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    page = await api.get(f"/v1/registrations/{signed.json()['registrations'][1]['id']}", headers=mine)
    assert re.match(r"^Pay \$[\d,]+\.\d\d by card to keep Mia and Leo’s spots \(until ", page.json()["hold"]["text"])
    assert (
        await api.post(
            f"/v1/registrations/{signed.json()['registrations'][1]['id']}/release-checkout", headers={**mine, "Idempotency-Key": uuid4().hex}, json={}
        )
    ).status_code == 200
    assert [r["status"] for r in await _db.db.query("SELECT status FROM event_registrations WHERE order_id = $1", [signed.json()["order"]["id"]])] == [
        "expired",
        "expired",
    ]
    assert await _db.db.query("SELECT 1 FROM payments WHERE order_id = $1 AND status = 'pending'", [signed.json()["order"]["id"]]) == []
    both_ids = await api.post("/v1/bookings/x/release-checkout", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"registrationId": "y"})
    assert refusal(both_ids)[0:2] == (422, "invalid_input")


async def _held_pair(api: httpx.AsyncClient, req: str) -> tuple[dict, dict, dict, dict, dict]:
    teacher, coach = await _card_teacher(api)
    dave, mia, leo = await _family(api, teacher, coach)
    booked = await _book(api, await on_the_phone(dave), await _clinic(teacher, ["card"]), [mia, leo], "card", req)
    return teacher, coach, dave, None, booked


async def test_stale_checkout_voids_and_keeps_hold(api: httpx.AsyncClient) -> None:
    teacher, _coach, dave, _option, booked = await _held_pair(api, "req-drop-2")
    mine = await on_the_phone(dave)
    [leo_bid] = [b["id"] for b in booked["bookings"] if b["playerName"].startswith("Leo")]
    assert (await api.post(f"/v1/bookings/{leo_bid}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    await _people.pay_checkout(api, booked["checkoutUrl"])
    assert await notes(dave["userId"], "booking.refunded") == []
    assert await notes(dave["userId"], "booking.confirmed") == []
    [mia_bid] = [b["id"] for b in booked["bookings"] if b["id"] != leo_bid]
    [kept] = await _db.db.query("SELECT status, payment_status AS p FROM bookings WHERE id = $1", [mia_bid])
    assert (kept["status"], kept["p"]) == ("held", "due")
    assert await _db.db.query("SELECT status FROM payments WHERE order_id = $1 AND purpose <> 'card_setup'", [booked["order"]["id"]]) == [
        {"status": "canceled"},
        {"status": "canceled"},
    ]
    team = await on_the_phone(teacher)
    assert (await api.post(f"/v1/bookings/{mia_bid}/cancel", headers={**team, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    rows = await _db.db.query(
        "SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE booking_id = $1 AND paid_at IS NOT NULL", [mia_bid]
    )
    assert [(r["r"], r["f"]) for r in rows] == []


async def test_camp_one_checkout_one_notice(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_teacher(api)
    dave, mia, leo = await _family(api, teacher, coach)
    mine = await on_the_phone(dave)
    event_id, option_id = await _camp(api, coach, ["card"])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**mine, "Idempotency-Key": "req-camp-1"},
        json={"photoConsent": True, "method": "card", "entries": [{"playerId": mia, "optionId": option_id}, {"playerId": leo, "optionId": option_id}]},
    )
    assert signed.status_code in (200, 201), signed.text[:300]

    assert (signed.json()["order"]["playersText"], signed.json()["order"]["totalCents"]) == ("Mia and Leo", 48000 + processing_fee_cents(48000))
    await _people.pay_checkout(api, signed.json()["checkoutUrl"])
    assert [r["status"] for r in await _db.db.query("SELECT status FROM event_registrations WHERE order_id = $1", [signed.json()["order"]["id"]])] == [
        "confirmed",
        "confirmed",
    ]
    [note] = await notes(dave["userId"], "event.registered")
    assert note["title"] == "You’re signed up: Winter Junior Camp"
    assert teacher


async def test_camp_venmo_one_sent_for_total(api: httpx.AsyncClient) -> None:
    teacher, coach = await _people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    dave, mia, leo = await _family(api, teacher, coach)
    mine = await on_the_phone(dave)
    event_id, option_id = await _camp(api, coach, ["venmo"])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**mine, "Idempotency-Key": "req-camp-3"},
        json={"photoConsent": True, "method": "venmo", "entries": [{"playerId": mia, "optionId": option_id}, {"playerId": leo, "optionId": option_id}]},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    page = await api.get(f"/v1/registrations/{signed.json()['registrations'][0]['id']}", headers=mine)
    assert page.json()["howToPay"]["amountCents"] == 48000
    assert (
        await api.post(f"/v1/orders/{signed.json()['order']['id']}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    summary = (await api.get("/v1/coach/money/summary", headers=coach)).json()
    assert summary["owedEvents"] == []
    [claim] = summary["claims"]["rows"]
    assert (claim["orderId"], claim["amountCents"]) == (signed.json()["order"]["id"], 48000)
    assert claim["playerName"] in ("Mia and Leo", "Leo and Mia")
    assert (
        await api.post(f"/v1/orders/{signed.json()['order']['id']}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 200
    assert [r["p"] for r in await _db.db.query("SELECT payment_status AS p FROM event_registrations WHERE order_id = $1", [signed.json()["order"]["id"]])] == [
        "paid_external",
        "paid_external",
    ]


async def test_coach_cannot_book_own_lesson(api: httpx.AsyncClient) -> None:
    teacher, coach = await _people.coach("Alex Rivera")
    group = await world.lesson(teacher, kind="group", title="Clinic", capacity=4, methods=["cash"], priceCents=4000, audience="adults")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [teacher["playerId"]])
    await _db.db.query("UPDATE users SET plays_tennis = true WHERE id = $1", [teacher["userId"]])
    denied = await api.post("/v1/bookings", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "method": "cash"})
    assert refusal(denied) == (403, "forbidden", "own_session"), denied.text[:300]


async def test_late_cancel_keeps_topay_and_charge_equal(api: httpx.AsyncClient) -> None:
    teacher, _coach = await _card_teacher(api)
    dave, mia, leo = await _family(api, teacher, _coach)
    mine = await on_the_phone(dave)
    booked = await _book(api, mine, await _clinic(teacher, ["card"]), [mia, leo], "card", "req-late-failed")
    await _people.pay_checkout(api, booked["checkoutUrl"])
    [mia_bid] = [b["id"] for b in booked["bookings"] if b["playerName"].startswith("Mia")]
    await _db.db.query("UPDATE bookings SET status = 'late_cancelled', payment_status = 'failed', balance_due_cents = 2000 WHERE id = $1", [mia_bid])

    expected = 2000 + processing_fee_cents(2000)
    topay = (await api.get("/v1/payments/to-pay", headers=mine)).json()
    [line] = [i for i in topay["items"] if i["bookingId"] == mia_bid]
    assert line["amountCents"] == expected
    detail = await api.get(f"/v1/bookings/{mia_bid}", headers=mine)
    assert detail.json()["payByCard"]["totalCents"] == expected
    pay = await api.post(f"/v1/bookings/{mia_bid}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert pay.status_code == 200, pay.text[:300]
    [charge] = await _db.db.query(
        "SELECT amount_cents + processing_fee_cents AS t FROM payments WHERE booking_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1", [mia_bid]
    )
    assert charge["t"] == expected


async def test_both_declined_plain_total_both_ways(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_teacher(api)
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    dave, mia, leo = await _family(api, teacher, coach)
    mine = await on_the_phone(dave)
    group = await world.lesson(
        teacher,
        kind="group",
        title="Junior Clinic",
        audience="juniors",
        capacity=4,
        methods=["venmo", "card"],
        cardTiming="at_booking",
        priceCents=9000,
        startDate=world.in_days(5),
        startTime="18:00",
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    booked = await _book(api, mine, session["id"], [mia, leo], "card", "req-both-failed")
    await _people.pay_checkout(api, booked["checkoutUrl"])
    await _db.db.query("UPDATE bookings SET payment_status = 'failed' WHERE order_id = $1", [booked["order"]["id"]])

    card_total = 18000 + processing_fee_cents(18000)
    topay = (await api.get("/v1/payments/to-pay", headers=mine)).json()
    [item] = [i for i in topay["items"] if i["orderId"] == booked["order"]["id"]]
    assert (item["amountCents"], item["method"], item["howText"]) == (18000, "venmo", f"$180 by Venmo, or ${card_total / 100:.2f} by card")
    todo = (await api.get("/v1/todo", headers=mine)).json()
    [card] = [c for c in todo["cards"] if c["kind"] == "pay" and "Junior Clinic" in c["text"]]
    assert re.match(r"^You need to pay Alex \$180 for Junior Clinic \(Mia and Leo\) on (?:Sun|Mon|Tue|Wed|Thu|Fri|Sat), [A-Z][a-z]{2} \d{1,2}\.$", card["text"])
    assert [a["label"] for a in card["actions"]] == ["Pay", "I paid"]


async def test_open_claim_refuses_card_with_coach_name(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_teacher(api)
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    dave, mia, leo = await _family(api, teacher, coach)
    mine = await on_the_phone(dave)
    group = await world.lesson(
        teacher,
        kind="group",
        title="Junior Clinic",
        audience="juniors",
        capacity=4,
        methods=["venmo", "card"],
        cardTiming="at_booking",
        priceCents=4000,
        startDate=world.in_days(5),
        startTime="18:00",
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    booked = await _book(api, mine, session["id"], [mia, leo], "venmo", "req-claim-order")
    assert (
        await api.post(f"/v1/orders/{booked['order']['id']}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    denied = await api.post(f"/v1/orders/{booked['order']['id']}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert refusal(denied)[0:3] == (409, "conflict", "claim_pending"), denied.text[:300]
    assert re.match(r"^You told \S+ you paid\. Waiting for \S+ to confirm\.$", denied.json()["error"]["message"]), denied.text[:300]
    assert coach
