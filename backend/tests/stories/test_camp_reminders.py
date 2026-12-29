from datetime import datetime, timedelta
from uuid import uuid4

import httpx

from app.core import clock
from app.core import db as _db
from app.domains.events.service import reminders
from app.domains.events.service.reminders import reminder_text
from app.domains.payments.service import order_reminder
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories import people as _people
from tests.stories.conftest import keyed


def _candidate(**overrides) -> dict:
    base = {
        "registrationId": "reg_1",
        "eventKind": "camp",
        "orderId": None,
        "sentAt": None,
        "bookedByUserId": "usr_1",
        "playerName": "Mia Kim",
        "title": "Winter Camp",
        "timezone": "America/Los_Angeles",
        "organizer": "Alex",
        "firstStartsAt": datetime(2026, 12, 26, 17, 0, 0),
        "lastEndsAt": datetime(2026, 12, 28, 20, 0, 0),
        "amountCents": 30000,
        "canPayByCard": False,
        "lastRemindedAt": None,
    }
    base.update(overrides)
    return base


def test_reminder_text_variants() -> None:
    plain = reminder_text(_candidate())
    assert "Winter Camp" in plain["title"] and "$300" in plain["body"]
    sent = reminder_text(_candidate(sentAt=datetime(2026, 12, 20, 12, 0, 0)))
    assert sent["body"] != plain["body"]
    card = reminder_text(_candidate(canPayByCard=True))
    assert card["body"] != plain["body"]


async def test_auto_reminders_skip_and_send(api: httpx.AsyncClient) -> None:

    _teacher, _headers, maya, _event, _option, reg_id = await money.camp_world(api, methods=["venmo"])
    sent_count = await reminders.enqueue_registration_reminders(_db.db, clock.now() + timedelta(days=15))
    assert sent_count >= 1
    again = await reminders.enqueue_registration_reminders(_db.db, clock.now() + timedelta(days=15))
    assert again == 0
    [row] = await _db.db.query("SELECT sent_at FROM event_registrations WHERE id = $1", [reg_id])
    assert row["sent_at"] is None
    _ = maya


async def test_remind_order_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, card=True)
    made = await _world.camp(teacher, methods=["card"], audience="juniors", options=[{"label": "Whole camp", "priceCents": 24000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY price_cents DESC LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    young = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim")]
    for kid in young:
        await _db.db.query("UPDATE players SET tier = 'green_ball', ntrp = 3.0 WHERE id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in young], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:200]
    order_id = signed.json()["order"]["id"]
    try:
        await order_reminder.remind_to_pay(teacher, order_id="ord_missing")
        raise AssertionError("want 404")
    except Exception as error:
        assert getattr(error, "code", "") == "not_found", error
    [mia_reg] = [r["id"] for r in signed.json()["registrations"]][:1]
    checkout = await api.post(f"/v1/registrations/{mia_reg}/checkout", headers=keyed(await on_the_phone(dave)), json={})
    assert checkout.status_code == 200, checkout.text[:200]
    await _people.pay_checkout(api, checkout.json()["checkoutUrl"])
    try:
        await order_reminder.remind_to_pay(teacher, order_id=order_id)
        raise AssertionError("want nothing_owed")
    except Exception as error:
        assert getattr(error, "details", {}).get("reason") == "nothing_owed", error


async def test_reminder_texts(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))

    async def _camp(title: str, methods: list[str]) -> tuple[str, str]:
        made = await api.post(
            "/v1/host/events",
            headers={**auth, "Idempotency-Key": uuid4().hex},
            json={
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": title,
                "capacity": 30,
                "audience": "adults",
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": methods,
                "options": [{"label": "Whole camp", "priceCents": 5000}],
            },
        )
        assert made.status_code in (200, 201), made.text[:200]
        event_id = made.json()["event"]["id"]
        published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
        assert published.status_code == 200, published.text[:200]
        [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
        return event_id, option["id"]

    async def _join(event_id: str, option_id: str, name: str) -> tuple[dict, str]:
        person = await _world.player(name)
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option_id, "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        return person, signed.json()["registration"]["id"]

    card_id, card_opt = await _camp("Card Camp", ["venmo", "card"])
    _, card_reg = await _join(card_id, card_opt, "Maya Chen")
    card_remind = await api.post(f"/v1/host/registrations/{card_reg}/remind", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert card_remind.status_code == 200, card_remind.text[:300]
    [card_note] = await _db.db.query("SELECT body FROM notifications WHERE kind = 'payment.reminder' AND link LIKE $1", [f"%{card_reg}%"])
    assert "Pay by card here" in card_note["body"]
    cash_id, cash_opt = await _camp("Cash Camp", ["venmo"])
    _, cash_reg = await _join(cash_id, cash_opt, "Dave Kim")
    cash_remind = await api.post(f"/v1/host/registrations/{cash_reg}/remind", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert cash_remind.status_code == 200, cash_remind.text[:300]
    [cash_note] = await _db.db.query("SELECT body FROM notifications WHERE kind = 'payment.reminder' AND link LIKE $1", [f"%{cash_reg}%"])
    assert "Please pay" in cash_note["body"]
    _, sent_reg = await _join(cash_id, cash_opt, "Sam Lee")
    await _db.db.query("UPDATE event_registrations SET sent_at = now(), sent_method = 'venmo', sent_cents = price_cents WHERE id = $1", [sent_reg])
    sent_remind = await api.post(f"/v1/host/registrations/{sent_reg}/remind", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert sent_remind.status_code == 200, sent_remind.text[:300]
    [sent_note] = await _db.db.query(
        "SELECT body FROM notifications WHERE kind = 'payment.reminder' AND link LIKE $1 ORDER BY created_at DESC LIMIT 1", [f"%{sent_reg}%"]
    )
    assert "check your payment" in sent_note["body"]
    _ = teacher


async def test_auto_reminder_skips(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))

    async def _camp(title: str) -> tuple[str, str]:
        made = await api.post(
            "/v1/host/events",
            headers={**auth, "Idempotency-Key": uuid4().hex},
            json={
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": title,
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
        return event_id, option["id"]

    async def _shift(event_id: str, days_ago: int, hours_ago: int) -> None:
        await _db.db.query(
            "UPDATE event_days SET starts_at = starts_at - ($1 || ' days')::interval, ends_at = now() - ($2 || ' hours')::interval,"
            " status = 'scheduled' WHERE event_id = $3",
            [str(days_ago + 13), str(hours_ago), event_id],
        )

    async def _join(event_id: str, option_id: str, name: str) -> tuple[dict, str]:
        person = await _world.player(name)
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option_id, "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        return person, signed.json()["registration"]["id"]

    async def _auto_notes(reg_id: str, since: str) -> list:
        return await _db.db.query(
            "SELECT kind FROM notifications WHERE kind = 'payment.reminder' AND link LIKE $1 AND created_at > $2::timestamptz",
            [f"%{reg_id}%", since],
        )

    async def _auto_rows(reg_id: str) -> list:
        return await _db.db.query("SELECT step, skipped FROM payment_reminders WHERE registration_id = $1 AND kind = 'auto'", [reg_id])

    recent_id, recent_opt = await _camp("Recent Camp")
    _, recent_reg = await _join(recent_id, recent_opt, "Maya Chen")
    await _shift(recent_id, 2, 1)
    [now] = await _db.db.query("SELECT now()::text AS at")
    await reminders.enqueue_registration_reminders(_db.db, clock.now())
    assert await _auto_rows(recent_reg) == []
    assert await _auto_notes(recent_reg, now["at"]) == []
    old_id, old_opt = await _camp("Old Camp")
    _, old_reg = await _join(old_id, old_opt, "Past Pam")
    await _shift(old_id, 3, 48)
    manual = await api.post(f"/v1/host/registrations/{old_reg}/remind", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert manual.status_code == 200, manual.text[:300]
    [now2] = await _db.db.query("SELECT now()::text AS at")
    await reminders.enqueue_registration_reminders(_db.db, clock.now())
    assert await _auto_rows(old_reg) == [{"step": 1, "skipped": True}]
    assert await _auto_notes(old_reg, now2["at"]) == []
    sent_id, sent_opt = await _camp("Sent Camp")
    _, sent_reg = await _join(sent_id, sent_opt, "Sam Lee")
    await _shift(sent_id, 3, 48)
    await _db.db.query("UPDATE event_registrations SET sent_at = now(), sent_method = 'venmo', sent_cents = price_cents WHERE id = $1", [sent_reg])
    [now3] = await _db.db.query("SELECT now()::text AS at")
    await reminders.enqueue_registration_reminders(_db.db, clock.now())
    assert await _auto_rows(sent_reg) == []
    assert await _auto_notes(sent_reg, now3["at"]) == []
    _ = teacher
