from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.service.waitlist import expire_registration_holds
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed
from tests.stories.money import notes


async def test_expired_card_order_cancels_the_stale_payment(api: httpx.AsyncClient) -> None:
    teacher, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    await people.connect_card(api, teacher)
    made = await world.camp(
        teacher,
        title="Camp",
        methods=["card"],
        audience="all",
        capacity=20,
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[{"label": "Whole camp", "priceCents": 4000}],
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(13), "startTime": "09:00", "endTime": "12:00"},
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await world.player("Dave Kim")
    juniors = await people.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    mine = await on_the_phone(dave)
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"optionId": option["id"], "playerId": dave_player["id"]}, {"optionId": option["id"], "playerId": juniors[0]["id"]}],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    regs = placed.json()["registrations"]
    [checkout] = await _db.db.query(
        "SELECT checkout_url AS u FROM payments WHERE registration_id = ANY($1) AND status = 'pending' LIMIT 1", [[r["id"] for r in regs]]
    )
    await _db.db.query("UPDATE event_registrations SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [regs[0]["id"]])
    assert await expire_registration_holds(_db.db) == 1
    await people.pay_checkout(api, checkout["u"])
    rows = await _db.db.query("SELECT status FROM event_registrations WHERE id = ANY($1)", [[r["id"] for r in regs]])
    assert [r["status"] for r in rows] == ["expired", "expired"]
    pays = await _db.db.query("SELECT status FROM payments WHERE registration_id = ANY($1)", [[r["id"] for r in regs]])
    assert [p["status"] for p in pays] == ["canceled", "canceled"]
    charged = await _db.db.query("SELECT id FROM payments WHERE registration_id = ANY($1) AND paid_at IS NOT NULL", [[r["id"] for r in regs]])
    assert charged == []

    [booker] = await _db.db.query("SELECT booked_by_user_id AS u FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    assert await notes(booker["u"], "event.refunded") == []
    assert await notes(dave["userId"], "event.refunded") == []
    _ = teacher


async def _card_order(api: httpx.AsyncClient) -> tuple[dict, list[dict], str]:
    teacher, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    await people.connect_card(api, teacher)
    made = await world.camp(
        teacher,
        title="Camp",
        methods=["card"],
        audience="all",
        capacity=20,
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[{"label": "Whole camp", "priceCents": 4000}],
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(13), "startTime": "09:00", "endTime": "12:00"},
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await world.player("Dave Kim")
    juniors = await people.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    mine = await on_the_phone(dave)
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"optionId": option["id"], "playerId": dave_player["id"]}, {"optionId": option["id"], "playerId": juniors[0]["id"]}],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    regs = placed.json()["registrations"]
    [checkout] = await _db.db.query(
        "SELECT checkout_url AS u FROM payments WHERE registration_id = ANY($1) AND status = 'pending' LIMIT 1", [[r["id"] for r in regs]]
    )
    return mine, regs, checkout["u"]


async def test_stale_payment_after_a_cancel_keeps_the_other_signup(api: httpx.AsyncClient) -> None:
    mine, regs, url = await _card_order(api)
    gone = await api.post(f"/v1/registrations/{regs[1]['id']}/cancel", headers=keyed(mine), json={})
    assert gone.is_success, gone.text[:300]
    await people.pay_checkout(api, url)
    joined = "SELECT r.status, p.status AS payment FROM event_registrations r JOIN payments p ON p.registration_id = r.id ORDER BY r.order_position"
    assert [(r["status"], r["payment"]) for r in await _db.db.query(joined)] == [("held", "canceled"), ("cancelled", "canceled")]
    [booker] = await _db.db.query("SELECT booked_by_user_id AS id FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    assert await notes(booker["id"], "event.refunded") == []
    fresh = await api.post(f"/v1/registrations/{regs[0]['id']}/checkout", headers=keyed(mine), json={})
    assert fresh.status_code == 200, fresh.text[:200]
    await people.pay_checkout(api, fresh.json()["checkoutUrl"])
    [kept] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    assert kept["status"] == "confirmed"
    [paid] = await _db.db.query("SELECT status FROM payments WHERE registration_id = $1 AND paid_at IS NOT NULL", [regs[0]["id"]])
    assert paid["status"] == "succeeded"
    [left] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [regs[1]["id"]])
    assert left["status"] == "cancelled"
    assert await _db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND paid_at IS NOT NULL", [regs[1]["id"]]) == []


async def test_cancelled_card_order_cancels_on_pay(api: httpx.AsyncClient) -> None:
    mine, regs, url = await _card_order(api)
    for r in regs:
        gone = await api.post(f"/v1/registrations/{r['id']}/cancel", headers=keyed(mine), json={})
        assert gone.is_success, gone.text[:300]
    await people.pay_checkout(api, url)
    rows = await _db.db.query("SELECT status FROM event_registrations WHERE id = ANY($1)", [[r["id"] for r in regs]])
    assert [r["status"] for r in rows] == ["cancelled", "cancelled"]
    pays = await _db.db.query("SELECT status FROM payments WHERE registration_id = ANY($1)", [[r["id"] for r in regs]])
    assert [p["status"] for p in pays] == ["canceled", "canceled"]
    charged = await _db.db.query("SELECT id FROM payments WHERE registration_id = ANY($1) AND paid_at IS NOT NULL", [[r["id"] for r in regs]])
    assert charged == []

    [booker] = await _db.db.query("SELECT booked_by_user_id AS u FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    assert await notes(booker["u"], "event.refunded") == []
