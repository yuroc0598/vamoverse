from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories import people as _people
from tests.stories.conftest import keyed


async def test_day_cancel_guards(api: httpx.AsyncClient) -> None:
    _teacher, headers, _maya, event_id, _option, _reg = await money.camp_world(api, methods=["venmo"])
    [day] = await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [event_id])
    bogus = await api.post(f"/v1/host/events/{event_id}/days/day_missing/cancel", headers=keyed(headers), json={"reasonKey": "weather"})
    assert bogus.status_code == 404
    first = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=keyed(headers), json={"reasonKey": "weather"})
    assert first.status_code == 200, first.text[:200]
    again = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=keyed(headers), json={"reasonKey": "weather"})
    assert again.status_code == 409
    assert again.json()["error"]["details"]["reason"] == "day_cancelled"
    [day2] = await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1 OFFSET 1", [event_id])
    await _db.db.query(
        "UPDATE event_days SET starts_at = now() - interval '3 days', ends_at = now() + interval '3 days', status = 'scheduled' WHERE id = $1",
        [day2["id"]],
    )
    started = await api.post(f"/v1/host/events/{event_id}/days/{day2['id']}/cancel", headers=keyed(headers), json={"reasonKey": "weather"})
    assert started.status_code == 409, started.text[:200]
    assert started.json()["error"]["details"]["reason"] == "started"


async def test_cancel_one_day_preview_and_confirm(api: httpx.AsyncClient) -> None:

    _teacher, _headers, maya, event_id, _option, reg_id = await money.camp_world(api, methods=["venmo"], two_days=True)
    auth = keyed(await on_the_phone(maya))
    [day] = await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date DESC LIMIT 1", [event_id])
    preview = await api.get(f"/v1/registrations/{reg_id}/days/{day['id']}/cancel-preview", headers=auth)
    assert preview.status_code == 200, preview.text[:200]
    body = preview.json()
    assert body["shareCents"] == 10000
    assert body["priceAfterCents"] == 30000
    assert body["wholeCancelled"] is False
    assert "$100" in body["refundLine"]
    bogus = await api.get(f"/v1/registrations/{reg_id}/days/day_missing/cancel-preview", headers=auth)
    assert bogus.status_code == 404

    dave = await _world.player("Dave Kim")
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    [short] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND label = 'Two days' LIMIT 1", [event_id])

    partial = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": short["id"], "playerId": dave_player["id"], "photoConsent": True, "method": "venmo"},
    )
    assert partial.status_code in (200, 201), partial.text[:200]
    [partial_reg] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, dave_player["id"]])
    outside = await api.get(f"/v1/registrations/{partial_reg['id']}/days/{day['id']}/cancel-preview", headers=keyed(await on_the_phone(dave)))
    assert outside.status_code == 400
    assert outside.json()["error"]["details"]["reason"] == "not_included"
    done = await api.post(f"/v1/registrations/{reg_id}/days/{day['id']}/cancel", headers={**auth, "Idempotency-Key": uuid4().hex})
    assert done.status_code == 200, done.text[:200]
    [row] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert row["status"] == "confirmed"
    assert "cancelled" in done.json()["summary"].lower()


async def test_day_cancel_texts(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))

    async def _camp(title: str, start_in: int, methods: list[str]) -> tuple[str, str]:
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
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": methods,
                "options": [{"label": "Whole camp", "priceCents": 9000}],
            },
        )
        assert made.status_code in (200, 201), made.text[:200]
        event_id = made.json()["event"]["id"]
        published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
        assert published.status_code == 200, published.text[:200]
        [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
        [day] = await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [event_id])
        return event_id, option["id"], day["id"]

    async def _join(event_id: str, option_id: str, name: str, method: str) -> tuple[dict, str]:
        person = await _world.player(name)
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option_id, "playerId": pid["id"], "photoConsent": True, "method": method},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        return person, signed.json()["registration"]["id"]

    event_id, option_id, day_id = await _camp("Text Camp", 10, ["card"])
    paid_person, paid_reg = await _join(event_id, option_id, "Maya Chen", "card")
    paid_checkout = await api.post(f"/v1/registrations/{paid_reg}/checkout", headers=keyed(await on_the_phone(paid_person)), json={})
    assert paid_checkout.status_code == 200, paid_checkout.text[:200]
    await _people.pay_checkout(api, paid_checkout.json()["checkoutUrl"])
    refund_day = await api.post(f"/v1/registrations/{paid_reg}/days/{day_id}/cancel", headers=keyed(await on_the_phone(paid_person)), json={})
    assert refund_day.status_code == 200, refund_day.text[:200]
    assert refund_day.json()["refundedCents"] > 0
    assert "on its way back" in refund_day.json()["summary"]
    held_person, held_reg = await _join(event_id, option_id, "Dave Kim", "card")
    held_checkout = await api.post(f"/v1/registrations/{held_reg}/checkout", headers=keyed(await on_the_phone(held_person)), json={})
    assert held_checkout.status_code == 200, held_checkout.text[:200]
    pending_day = await api.post(f"/v1/registrations/{held_reg}/days/{day_id}/cancel", headers=keyed(await on_the_phone(held_person)), json={})
    assert pending_day.status_code == 200, pending_day.text[:200]
    assert "The price is now" in pending_day.json()["summary"]
    late_id, late_opt, late_day = await _camp("Late Camp", 3, ["venmo"])
    late_person, late_reg = await _join(late_id, late_opt, "Sam Lee", "venmo")
    late_day = await api.post(f"/v1/registrations/{late_reg}/days/{late_day}/cancel", headers=keyed(await on_the_phone(late_person)), json={})
    assert late_day.status_code == 200, late_day.text[:200]
    assert "kept" in late_day.json()["summary"]
    _ = teacher
