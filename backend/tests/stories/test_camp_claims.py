from uuid import uuid4

import httpx
import pytest

from app.core import clock as _clock
from app.core import db as _db
from app.core.errors import AppError
from app.domains.events.service import sent as sent_svc
from app.domains.payments.service.claim_checks import open_claim_check as _open
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_double_mark_sent_keeps_first(api: httpx.AsyncClient) -> None:
    _teacher, _headers, maya, _event, _option, reg_id = await money.camp_world(api, methods=["venmo"])
    first = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert first.status_code == 200, first.text[:200]
    [at] = await _db.db.query("SELECT sent_at FROM event_registrations WHERE id = $1", [reg_id])
    second = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert second.status_code == 200, second.text[:200]
    [still] = await _db.db.query("SELECT sent_at FROM event_registrations WHERE id = $1", [reg_id])
    assert still["sent_at"] == at["sent_at"]


async def test_claim_check_flow(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))

    async def _camp(title: str, start_in: int) -> tuple[str, str]:
        made = await api.post(
            "/v1/host/events",
            headers={**auth, "Idempotency-Key": uuid4().hex},
            json={
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": title,
                "capacity": 30,
                "audience": "adults",
                "schedule": {
                    "startDate": _world.in_days(start_in),
                    "endDate": _world.in_days(start_in + 2),
                    "startTime": "09:00",
                    "endTime": "12:00",
                },
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
                "methods": ["venmo"],
                "options": [{"label": "Whole camp", "priceCents": 5000}],
            },
        )
        assert made.status_code in (200, 201), made.text[:200]
        event_id = made.json()["event"]["id"]
        published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
        assert published.status_code == 200, published.text[:200]
        [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
        return event_id, option["id"]

    async def _sent_cancel(event_id: str, option_id: str, name: str) -> tuple[dict, str]:
        person = await _world.player(name)
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option_id, "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        reg_id = signed.json()["registration"]["id"]
        sent = await api.post(
            f"/v1/registrations/{reg_id}/mark-sent", headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
        )
        assert sent.status_code == 200, sent.text[:200]
        gone = await api.post(f"/v1/registrations/{reg_id}/cancel", headers=keyed(await on_the_phone(person)), json={})
        assert gone.status_code == 200, gone.text[:200]
        return person, reg_id

    full_id, full_opt = await _camp("Full Camp", 10)
    maya, full_reg = await _sent_cancel(full_id, full_opt, "Maya Chen")
    detail = await api.get(f"/v1/registrations/{full_reg}", headers=keyed(await on_the_phone(maya)))
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["claimState"] is not None
    assert "is checking" in detail.json()["claimState"]["text"]
    assert "sends it back" in detail.json()["claimState"]["text"]
    [check] = await _db.db.query("SELECT id FROM claim_checks WHERE registration_id = $1", [full_reg])
    answer = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"got": True})
    assert answer.status_code == 200, answer.text[:300]
    repeat = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"got": True})
    assert repeat.status_code == 200, repeat.text[:300]
    assert repeat.json()["message"] == "Already answered."
    late_id, late_opt = await _camp("Late Camp", 3)
    dave, late_reg = await _sent_cancel(late_id, late_opt, "Dave Kim")

    [coach_row] = await _db.db.query("SELECT id FROM users WHERE id = $1", [teacher["userId"]])
    await _open(
        _db.db,
        {
            "providerId": coach_row["id"],
            "target": {"registrationId": late_reg},
            "claimCents": 5000,
            "method": "cash",
            "claimedAt": _clock.now(),
            "backCents": 0,
            "reason": "cash probe",
        },
    )
    assert await _db.db.query("SELECT id FROM claim_checks WHERE reason = 'cash probe'") == []
    late_detail = await api.get(f"/v1/registrations/{late_reg}", headers=keyed(await on_the_phone(dave)))
    assert late_detail.status_code == 200, late_detail.text[:200]
    assert late_detail.json()["claimState"] is not None
    assert "sends $25.01 back" in late_detail.json()["claimState"]["text"]
    [late_check] = await _db.db.query("SELECT id FROM claim_checks WHERE registration_id = $1", [late_reg])
    late_answer = await api.post(f"/v1/coach/money/checks/{late_check['id']}/answer", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"got": True})
    assert late_answer.status_code == 200, late_answer.text[:300]
    await _db.db.query("UPDATE claim_checks SET got = false WHERE id = $1", [late_check["id"]])
    lost_detail = await api.get(f"/v1/registrations/{late_reg}", headers=keyed(await on_the_phone(dave)))
    assert lost_detail.status_code == 200, lost_detail.text[:200]
    assert lost_detail.json()["claimState"] is not None
    assert "get your" in lost_detail.json()["claimState"]["text"]
    _ = teacher


async def test_hold_notice_shapes(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Hold Camp",
            "capacity": 30,
            "audience": "juniors",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo", "card"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    parent = await _world.player("Pat Lee")
    await _world.junior(parent, "Alpha Kid", 2015)
    await _world.junior(parent, "Beta Kid", 2016)
    kids = await _db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 ORDER BY created_at", [parent["userId"]])
    assert len(kids) == 2

    async def _held_signup(player_id: str) -> str:
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(parent)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option["id"], "playerId": player_id, "photoConsent": True, "method": "card"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        return signed.json()["registration"]["id"]

    alpha_reg = await _held_signup(kids[0]["id"])
    beta_reg = await _held_signup(kids[1]["id"])
    [alpha_pay] = await _db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending'", [alpha_reg])
    await _db.db.query("UPDATE payments SET checkout_lead_id = $1 WHERE registration_id = $2", [alpha_pay["id"], beta_reg])
    await _db.db.query("UPDATE event_registrations SET player_name = '' WHERE id = $1", [beta_reg])
    detail = await api.get(f"/v1/registrations/{alpha_reg}", headers=keyed(await on_the_phone(parent)))
    assert detail.status_code == 200, detail.text[:200]
    hold = detail.json()["hold"]
    assert hold is not None
    assert "keep Alpha\u2019s spot" in hold["text"]
    assert " and " not in hold["text"]
    await _db.db.query("UPDATE payments SET purpose = 'card_setup' WHERE registration_id = $1", [alpha_reg])
    setup_detail = await api.get(f"/v1/registrations/{alpha_reg}", headers=keyed(await on_the_phone(parent)))
    assert setup_detail.status_code == 200, setup_detail.text[:200]
    setup_hold = setup_detail.json()["hold"]
    assert setup_hold is not None
    assert setup_hold["text"].startswith("Save a card to keep Alpha\u2019s spot")
    _ = teacher


async def test_mark_sent_idempotent(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Sent Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    person = await _world.player("Maya Chen")
    [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:200]
    reg_id = signed.json()["registration"]["id"]
    [order] = await _db.db.query("SELECT order_id FROM event_registrations WHERE id = $1", [reg_id])
    gone = await api.post(
        "/v1/registrations/reg_missing/mark-sent", headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
    )
    assert gone.status_code == 404, gone.text[:200]
    with pytest.raises(AppError) as direct:
        await sent_svc.mark_registration_sent(_db.db, "reg_missing", "venmo")
    assert direct.value.code == "not_found"
    first = await api.post(
        f"/v1/registrations/{reg_id}/mark-sent", headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
    )
    assert first.status_code == 200, first.text[:200]
    second = await api.post(
        f"/v1/registrations/{reg_id}/mark-sent", headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
    )
    assert second.status_code == 200, second.text[:200]
    [notes] = await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'payment.sent' AND link LIKE $1", [f"%{event_id}%"])
    assert notes["n"] == 1
    with pytest.raises(AppError) as missing:
        await sent_svc.mark_registration_order_sent(_db.db, "ord_missing", "venmo")
    assert missing.value.code == "not_found"
    junior_camp = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Sent Camp",
            "capacity": 30,
            "audience": "juniors",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert junior_camp.status_code in (200, 201), junior_camp.text[:200]
    junior_id = junior_camp.json()["event"]["id"]
    junior_pub = await api.post(f"/v1/host/events/{junior_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert junior_pub.status_code == 200, junior_pub.text[:200]
    [junior_opt] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [junior_id])
    await _world.junior(person, "Junior Chen", 2015)
    await _world.junior(person, "Second Chen", 2016)
    kids = await _db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 ORDER BY created_at", [person["userId"]])
    group_signed = await api.post(
        f"/v1/events/{junior_id}/registrations",
        headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={
            "optionId": junior_opt["id"],
            "playerId": pid["id"],
            "photoConsent": True,
            "entries": [{"playerId": kids[0]["id"], "optionId": junior_opt["id"]}, {"playerId": kids[1]["id"], "optionId": junior_opt["id"]}],
            "method": "venmo",
        },
    )
    assert group_signed.status_code in (200, 201), group_signed.text[:200]
    [group_order] = await _db.db.query("SELECT order_id FROM event_registrations WHERE event_id = $1 LIMIT 1", [junior_id])
    [order_row] = await _db.db.query("SELECT id FROM orders WHERE id = $1", [group_order["order_id"]])
    order_first = await api.post(
        f"/v1/orders/{order_row['id']}/mark-sent", headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
    )
    assert order_first.status_code == 200, order_first.text[:300]
    order_second = await api.post(
        f"/v1/orders/{order_row['id']}/mark-sent", headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
    )
    assert order_second.status_code == 200, order_second.text[:300]
    _ = teacher
    _ = order
