from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.money import answer_checks, camp_world, notes, open_pay_window


async def test_cancelled_day_then_event_gives_what_is_left(api: httpx.AsyncClient) -> None:
    _t, coach, maya, event_id, _option, reg_id = await camp_world(api)
    mine = await on_the_phone(maya)
    assert (
        await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["days"]
    gone = await api.post(
        f"/v1/host/events/{event_id}/days/{days[3]['id']}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
    )
    assert gone.status_code == 200, gone.text[:200]
    await answer_checks(api, coach)
    done = await api.post(f"/v1/host/events/{event_id}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"})
    assert done.status_code == 200, done.text[:200]
    await answer_checks(api, coach)
    [note] = await notes(maya["userId"], "event.cancelled")
    assert "sends $300 back" in note["body"]


async def test_small_claim_lowers_what_is_owed(api: httpx.AsyncClient) -> None:
    teacher, coach, maya, event_id, _option, reg_id = await camp_world(api)
    mine = await on_the_phone(maya)
    assert (
        await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    await _db.db.query("UPDATE event_registrations SET sent_cents = 25000 WHERE id = $1", [reg_id])
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["days"]
    preview = await api.get(f"/v1/host/events/{event_id}/days/{days[3]['id']}/cancel-preview", headers=coach)
    assert preview.status_code == 200, preview.text[:200]
    assert (preview.json()["directRefunds"], preview.json()["summary"]) == ([], "Nobody gets money back.")
    done = await api.post(
        f"/v1/host/events/{event_id}/days/{days[3]['id']}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
    )
    assert done.json()["summary"] == "Cancelled. Everyone is told."
    assert await notes(teacher["userId"], "payment.refund_directly") == []
    [note] = await notes(maya["userId"], "event.day_cancelled")
    assert "You now pay $100 less." in note["body"]
    detail = (await api.get(f"/v1/registrations/{reg_id}", headers=mine)).json()
    assert detail["howToPay"]["sent"]["amountCents"] == 25000 and detail["howToPay"]["sent"]["backCents"] == 0


async def test_cancel_day_preview_lists_direct_refunds(api: httpx.AsyncClient) -> None:
    _t, coach, maya, event_id, _option, reg_id = await camp_world(api)
    mine = await on_the_phone(maya)
    assert (
        await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["days"]
    preview = await api.get(f"/v1/host/events/{event_id}/days/{days[3]['id']}/cancel-preview", headers=coach)
    assert (preview.json()["notified"], preview.json()["refundedCents"], preview.json()["summary"]) == (
        1,
        0,
        "You send back: Maya Chen $100 by Venmo.",
    )
    assert preview.json()["directRefunds"] == [{"registrationId": reg_id, "playerName": "Maya Chen", "amountCents": 10000, "method": "venmo"}]
    assert (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["days"][3]["status"] == "scheduled"
    assert await notes(maya["userId"], "event.day_cancelled") == []
    done = await api.post(
        f"/v1/host/events/{event_id}/days/{days[3]['id']}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
    )
    assert done.json()["summary"] == "Cancelled. Everyone is told."


async def test_event_cancel_preview_matches_result(api: httpx.AsyncClient) -> None:
    _t, coach, maya, event_id, _option, reg_id = await camp_world(api, two_days=True)
    mine = await on_the_phone(maya)
    assert (
        await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["days"]
    assert (
        await api.post(
            f"/v1/host/events/{event_id}/days/{days[3]['id']}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
        )
    ).status_code == 200
    ann = await world.player("Ann Lee")
    ann_player = {"id": await people.player_id(ann["userId"])}
    [two_days] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND label = 'Two days'", [event_id])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(ann)), "Idempotency-Key": uuid4().hex},
        json={"optionId": two_days["id"], "playerId": ann_player["id"], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    await people.pay_checkout(api, signed.json()["checkoutUrl"])
    before = (await _db.db.query("SELECT count(*)::int AS n FROM notifications"))[0]["n"]
    preview = await api.get(f"/v1/host/events/{event_id}/cancel-preview", headers=coach)
    assert (preview.json()["notified"], preview.json()["refundedCents"]) == (2, 25778)
    assert preview.json()["summary"] == "Back to cards: $257.78. You send back: Maya Chen $300 by Venmo."
    assert (await _db.db.query("SELECT count(*)::int AS n FROM notifications"))[0]["n"] == before
    done = await api.post(f"/v1/host/events/{event_id}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"})
    assert (done.json()["refundedCents"], done.json()["summary"]) == (25778, "Cancelled. Everyone is told.")
    await answer_checks(api, coach)
    [note] = await notes(ann["userId"], "event.cancelled")
    assert "$257.78 is on its way back to you." in note["body"]
    [row] = [r for r in (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"] if r["registrationId"] == reg_id]
    assert row["closed"] is True and row["sentClaim"] is None
    assert row["refundDirect"]["amountCents"] == 40000 and row["refundDirect"]["method"] == "venmo" and row["refundDirect"]["payeeName"] == "Coach Alex"
    detail = (await api.get(f"/v1/registrations/{reg_id}", headers=mine)).json()
    assert detail["refundDirect"] == {"amountCents": 40000, "method": "venmo", "payeeName": "Coach Alex", "confirm": "Did you send Maya Chen $400 by Venmo?"}


async def test_claimed_then_cleared_card_pays(api: httpx.AsyncClient) -> None:
    _t, _coach, maya, _event, _option, reg_id = await camp_world(api)
    mine = await on_the_phone(maya)
    assert (
        await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    denied = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(denied)[2] == "claim_pending", denied.text[:200]
    await _db.db.query(
        "UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now() WHERE id = $1",
        [reg_id],
    )
    link = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    [paid] = await _db.db.query("SELECT payment_status AS s FROM event_registrations WHERE id = $1", [reg_id])
    assert paid["s"] == "paid"


async def test_claim_follows_cancel_rule(api: httpx.AsyncClient) -> None:
    await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    first = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], startTime="09:00")
    second = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], startTime="13:00")
    a = {"id": await people.session_id(first["offering"]["id"])}
    b = {"id": await people.session_id(second["offering"]["id"])}
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = ANY($1)", [[a["id"], b["id"]]]
    )
    await _db.db.query("UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya")
    made_a = await people.book(api, maya, a["id"], method="venmo")
    await open_pay_window(a["id"], keep_fee=True)
    assert (
        await api.post(
            f"/v1/bookings/{made_a['booking']['id']}/mark-sent",
            headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
            json={"method": "venmo"},
        )
    ).status_code == 200
    assert (
        await api.post(f"/v1/bookings/{made_a['booking']['id']}/cancel", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 200
    [note_a] = await notes(maya["userId"], "booking.cancelled")
    assert "Coach will check that your $60 arrived, then send $30 back." in note_a["body"]
    await _db.db.query("UPDATE providers SET late_cancel_fee_pct = 100 WHERE id = $1", [teacher["providerId"]])
    sam = await world.player("Sam")
    made_b = await people.book(api, sam, b["id"], method="venmo")
    await open_pay_window(b["id"], keep_fee=True)
    assert (
        await api.post(
            f"/v1/bookings/{made_b['booking']['id']}/mark-sent", headers={**(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
        )
    ).status_code == 200
    assert (
        await api.post(f"/v1/bookings/{made_b['booking']['id']}/cancel", headers={**(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 200
    [note_b] = await notes(sam["userId"], "booking.cancelled")
    assert "Coach will check that your $60 arrived." in note_b["body"]
    assert "send $60 back" not in note_b["body"] and "send $30 back" not in note_b["body"]
    _, coach_e, _maya_e, _event_e, _opt_e, reg_e = await camp_world(api)
    assert (
        await api.post(
            f"/v1/registrations/{reg_e}/mark-sent", headers={**(await on_the_phone(_maya_e)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
        )
    ).status_code == 200
    removed = await api.post(f"/v1/host/registrations/{reg_e}/remove", headers={**coach_e, "Idempotency-Key": uuid4().hex}, json={"refund": "none"})
    assert removed.status_code == 200, removed.text[:200]
    [note_e] = await notes(_maya_e["userId"], "event.removed")
    assert note_e["body"] == "Coach will check that your $400 arrived."


async def test_remove_and_cancel_tell_cash_payers(api: httpx.AsyncClient) -> None:
    teacher, coach, maya, _event, _option, reg_id = await camp_world(api, methods=["cash"])
    assert (await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    removed = await api.post(f"/v1/host/registrations/{reg_id}/remove", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"refund": "full"})
    assert removed.status_code == 200, removed.text[:200]
    [note] = await notes(maya["userId"], "event.removed")
    assert note["body"].startswith("Coach sends $400 back")
    assert len(await notes(teacher["userId"], "event.money_back")) == 1
    _t2, coach2, maya2, event2, _o2, reg2 = await camp_world(api, methods=["cash"])
    assert (await api.post(f"/v1/host/registrations/{reg2}/mark-paid", headers={**coach2, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    done = await api.post(f"/v1/host/events/{event2}/cancel", headers={**coach2, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"})
    assert done.status_code == 200, done.text[:200]
    [note2] = await notes(maya2["userId"], "event.cancelled")
    assert "sends $400 back" in note2["body"]


async def test_event_cancel_terms_early_and_late(api: httpx.AsyncClient) -> None:
    teacher, _coach, maya, event_id, _option, reg_id = await camp_world(api)
    mine = await on_the_phone(maya)
    assert (await api.get(f"/v1/registrations/{reg_id}", headers=mine)).json()["cancelTerms"]["summary"] == "Cancel for free."
    assert (
        await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    detail = (await api.get(f"/v1/registrations/{reg_id}", headers=mine)).json()
    assert (detail["cancelTerms"]["summary"], detail["cancelTerms"]["claimBackCents"]) == (
        "Coach will check that your $400 arrived, then send $400 back.",
        40000,
    )
    await _db.db.query(
        "UPDATE event_days SET starts_at = starts_at - interval '7 days', ends_at = ends_at - interval '7 days', date = date - 7 WHERE event_id = $1",
        [event_id],
    )
    detail = (await api.get(f"/v1/registrations/{reg_id}", headers=mine)).json()
    assert (detail["cancelTerms"]["summary"], detail["cancelTerms"]["claimBackCents"]) == (
        "Late fee $200. Coach will check that your $400 arrived, then send $200 back.",
        20000,
    )
    done = await api.post(f"/v1/registrations/{reg_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert done.json()["summary"] == "Cancelled. Everyone involved was told. Late fee $200. $200 came off your bill. If Coach got the $400, $200 comes back."
    [check] = await notes(teacher["userId"], "event.signup_cancelled")
    assert (check["title"], check["body"]) == ("Maya Chen cancelled Camp", "It was late, so Maya pays $200.")


async def test_refund_sent_lists_closes_once(api: httpx.AsyncClient) -> None:
    _t, coach, maya, event_id, _option, reg_id = await camp_world(api)
    mine = await on_the_phone(maya)
    assert (
        await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["days"]
    assert (
        await api.post(
            f"/v1/host/events/{event_id}/days/{days[3]['id']}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
        )
    ).status_code == 200
    await answer_checks(api, coach)
    [row] = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert row["refundDirect"]["amountCents"] == 10000 and row["refundDirect"]["method"] == "venmo"
    assert row["actions"]["refundSent"] is True
    assert (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["counts"]["owedCents"] == 0
    done = await api.post(f"/v1/host/events/{event_id}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"})
    assert done.status_code == 200, done.text[:200]
    await answer_checks(api, coach)
    money = (await api.get("/v1/coach/money/summary", headers=coach)).json()
    assert [r["registrationId"] for r in money["toRefund"]] == [reg_id]
    assert money["toRefund"][0]["amountCents"] == 40000 and money["toRefund"][0]["method"] == "venmo"
    stranger = await on_the_phone(await world.coach("Coach Bo"))
    denied = await api.post(f"/v1/host/registrations/{reg_id}/refund-sent", headers={**stranger, "Idempotency-Key": uuid4().hex}, json={})
    assert denied.status_code in (403, 404), denied.text[:200]
    first = await api.post(f"/v1/host/registrations/{reg_id}/refund-sent", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    second = await api.post(f"/v1/host/registrations/{reg_id}/refund-sent", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert sorted([first.json()["sent"], second.json()["sent"]]) == [False, True]
    third = await api.post(f"/v1/host/registrations/{reg_id}/refund-sent", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert third.json() == {"sent": False}
    [told] = await notes(maya["userId"], "payment.refund_sent")
    assert (told["title"], told["body"]) == ("Coach sent your $400 back by Venmo.", "Camp · Maya Chen.")
    after = (await api.get("/v1/coach/money/summary", headers=coach)).json()
    assert (after["collectedCents"], after["refundedCents"], after["toRefund"]) == (40000, 40000, [])
    [row] = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert row["refundDirect"] is None and row["actions"]["refundSent"] is False
    assert row["refundSent"]["amountCents"] == 40000 and row["refundSent"]["method"] == "venmo"
    detail = (await api.get(f"/v1/registrations/{reg_id}", headers=mine)).json()
    assert detail["refundDirect"] is None
    assert detail["refundSent"]["amountCents"] == 40000 and detail["refundSent"]["method"] == "venmo" and detail["refundSent"]["payeeName"] == "Coach Alex"


async def test_not_received_drops_claim_giveback(api: httpx.AsyncClient) -> None:
    _t, coach, _maya, event_id, _option, reg_id = await camp_world(api)
    mine = await on_the_phone(_maya)
    assert (
        await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["days"]
    assert (
        await api.post(
            f"/v1/host/events/{event_id}/days/{days[3]['id']}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
        )
    ).status_code == 200
    await _db.db.query(
        "UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now() WHERE id = $1",
        [reg_id],
    )
    [row] = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert (row["refundDirect"], row["owedCents"], row["sentClaim"]) == (None, 30000, None)
    assert (await api.get("/v1/coach/money/summary", headers=coach)).json()["toRefund"] == []


async def test_match_withdraw_keeps_claim_for_remove(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    made = await world.camp(
        teacher,
        kind="match",
        title="Open",
        audience="adults",
        methods=["venmo"],
        capacity=32,
        schedule={"startDate": world.in_days(14), "endDate": world.in_days(15), "startTime": "08:00", "endTime": "18:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[
            {
                "label": "Singles",
                "priceCents": 6000,
                "capacity": 16,
                "division": {"format": "singles", "gender": "open", "ageMin": None, "ageMax": None, "level": None},
            }
        ],
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    maya = await world.player("Maya Chen")
    player = {"id": await people.player_id(maya["userId"])}
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": player["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [reg] = signed.json()["registrations"]
    assert (
        await api.post(
            f"/v1/registrations/{reg['id']}/mark-sent", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
        )
    ).status_code == 200
    withdrawn = await api.post(f"/v1/host/registrations/{reg['id']}/withdraw", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reason": None})
    assert withdrawn.status_code == 200, withdrawn.text[:200]
    [row] = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert row["refundOptions"]["full"] == "Full refund: $60 — you send it back by Venmo"
    removed = await api.post(f"/v1/host/registrations/{reg['id']}/remove", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"refund": "full"})
    assert removed.status_code == 200, removed.text[:200]
    [note] = await notes(maya["userId"], "event.removed")
    assert note["body"] == "Coach will check that your $60 arrived, then send $60 back."
    [check] = await notes(teacher["userId"], "payment.claim_check")
    assert "Maya says they sent $60 by Venmo. Answer on Money." in check["body"]
    await answer_checks(api, coach)
    [refund] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["toRefund"]
    assert (refund["registrationId"], refund["amountCents"], refund["method"]) == (reg["id"], 6000, "venmo")


async def test_event_cancel_after_withdrawals_lists_both(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    made = await world.camp(
        teacher,
        kind="match",
        title="Open",
        audience="adults",
        methods=["card", "venmo"],
        capacity=32,
        schedule={"startDate": world.in_days(14), "endDate": world.in_days(15), "startTime": "08:00", "endTime": "18:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[
            {
                "label": "Singles",
                "priceCents": 6000,
                "capacity": 16,
                "division": {"format": "singles", "gender": "open", "ageMin": None, "ageMax": None, "level": None},
            }
        ],
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    ann = await world.player("Ann Lee")
    ann_player = {"id": await people.player_id(ann["userId"])}
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(ann)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": ann_player["id"], "photoConsent": True, "method": "card"},
    )
    assert first.status_code in (200, 201), first.text[:300]
    await people.pay_checkout(api, first.json()["checkoutUrl"])
    bo = await world.player("Bo Diaz")
    bo_player = {"id": await people.player_id(bo["userId"])}
    second = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(bo)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": bo_player["id"], "photoConsent": True, "method": "venmo"},
    )
    assert second.status_code in (200, 201), second.text[:300]
    [reg_b] = second.json()["registrations"]
    assert (
        await api.post(
            f"/v1/registrations/{reg_b['id']}/mark-sent", headers={**(await on_the_phone(bo)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
        )
    ).status_code == 200
    [reg_a] = first.json()["registrations"]
    for rid in (reg_a["id"], reg_b["id"]):
        withdrawn = await api.post(f"/v1/host/registrations/{rid}/withdraw", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reason": None})
        assert withdrawn.status_code == 200, withdrawn.text[:200]
    preview = await api.get(f"/v1/host/events/{event_id}/cancel-preview", headers=coach)
    assert (preview.json()["notified"], preview.json()["refundedCents"]) == (2, 6211)
    assert preview.json()["summary"] == "Back to cards: $62.11. You send back: Bo Diaz $60 by Venmo."
    done = await api.post(f"/v1/host/events/{event_id}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"})
    assert done.status_code == 200, done.text[:200]
    [paid] = await _db.db.query("SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE registration_id = $1", [reg_a["id"]])
    assert (paid["r"], paid["f"]) == (6000, 211)
    [note_a] = await notes(ann["userId"], "event.cancelled")
    assert "$62.11 is on its way back to you." in note_a["body"]
    [note_b] = await notes(bo["userId"], "event.cancelled")
    assert "Coach will check that your $60 arrived, then send $60 back." in note_b["body"]
    await answer_checks(api, coach)
    [refund] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["toRefund"]
    assert (refund["registrationId"], refund["amountCents"], refund["method"]) == (reg_b["id"], 6000, "venmo")
