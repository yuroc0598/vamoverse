from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events
from app.domains.events.service.registration_detail import (
    headline_for,
    pay_when_text,
    registration_order_owed,
    registration_partner_photo,
    registration_player_photo,
)
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


def _view(**over) -> dict:
    base = {"status": "confirmed", "paymentStatus": "due"}
    base.update(over)
    return base


def _event() -> dict:
    return {"timezone": "America/Los_Angeles", "refundFullDaysBefore": 7}


def test_headline_statuses() -> None:
    assert headline_for(_view(status="confirmed", paymentStatus="due"), "Alex")["title"] == "Signed up · pay Alex"
    assert headline_for(_view(status="confirmed", paymentStatus="paid"), "Alex", paid_cents=10000)["title"] == "You’re signed up · Paid $100"
    assert headline_for(_view(status="confirmed", paymentStatus="paid"), "Alex")["title"] == "You’re signed up"
    assert headline_for(_view(status="held"), "Alex")["title"] == "Finish paying to keep the spot"
    assert headline_for(_view(status="offered"), "Alex")["title"] == "A spot opened: take it"
    assert headline_for(_view(status="waitlisted"), "Alex")["title"].startswith("On the waitlist")
    assert headline_for(_view(status="withdrawn"), "Alex") == {"title": "Withdrawn", "tone": "danger"}
    assert headline_for(_view(status="expired"), "Alex")["title"] == "Spot released"
    assert headline_for(_view(status="cancelled"), "Alex")["title"] == "Cancelled"


def test_pay_when_texts() -> None:
    past = datetime(2020, 1, 1, tzinfo=UTC)
    future = datetime(2030, 1, 1, tzinfo=UTC)
    assert pay_when_text("cash", False, 5000, future, future, _event()) == "Bring $50 cash on Dec 31"
    assert pay_when_text("cash", False, 5000, past, past, _event()) == "Was due Dec 31"
    assert pay_when_text("venmo", False, 5000, future, future - timedelta(days=7), _event()) == "Pay by Mon, Dec 24"
    assert pay_when_text("venmo", False, 5000, past, past - timedelta(days=7), _event()) == "Was due Tue, Dec 24"


async def test_registration_photos_gate_on_access(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex")
    made = await _world.camp(teacher, methods=["venmo"], audience="juniors", options=[{"label": "Only", "priceCents": 10000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kid = await _world.junior(dave, "Mia Kim", _world.current_year() - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball', avatar_url = '/api/photos/mia' WHERE id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    reg_id = signed.json()["registration"]["id"]
    assert await registration_player_photo(_db.db, dave["userId"], teacher["providerId"], reg_id, "owner") == "/api/photos/mia"
    maya = await _world.player("Maya Chen")
    assert await registration_player_photo(_db.db, maya["userId"], teacher["providerId"], reg_id, "owner") is None
    host_seen = await registration_player_photo(_db.db, teacher["userId"], teacher["providerId"], reg_id, "host")
    assert host_seen == "/api/photos/mia"
    assert await registration_player_photo(_db.db, dave["userId"], teacher["providerId"], "reg_missing", "owner") is None

    coach = await money.coach(api, name="Coach Bo", card=True)
    match = await host_events.create_event(
        _db.db,
        coach["providerId"],
        coach,
        NewEvent.model_validate(
            {
                "kind": "match",
                "locationName": "Central Park Courts",
                "title": "Doubles Night",
                "audience": "adults",
                "capacity": 8,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Doubles", "priceCents": 2000, "capacity": 8, "division": {"format": "doubles", "gender": "open"}}],
            }
        ),
    )
    match_id = match["event"]["id"]
    published = await api.post(f"/v1/host/events/{match_id}/publish", headers={**keyed(await on_the_phone(coach)), "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [pair_option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [match_id])
    pair_regs = []
    maya_uid = ""
    for name in ("Maya Chen", "Dave Kim"):
        person = await _world.player(name)
        if name == "Maya Chen":
            maya_uid = person["userId"]
        await _db.db.query("UPDATE players SET ntrp = 3.0, avatar_url = '/api/photos/x' WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        entered = await api.post(
            f"/v1/events/{match_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": pair_option["id"], "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert entered.status_code in (200, 201), entered.text[:200]
        pair_regs.append(entered.json()["registration"]["id"])
    paired = await api.post(
        f"/v1/host/registrations/{pair_regs[0]}/pair",
        headers={**keyed(await on_the_phone(coach)), "Idempotency-Key": uuid4().hex},
        json={"partnerRegistrationId": pair_regs[1]},
    )
    assert paired.status_code == 204, paired.text[:200]
    assert await registration_partner_photo(_db.db, maya_uid, coach["providerId"], pair_regs[0], "owner") == "/api/photos/x"
    assert await registration_partner_photo(_db.db, maya_uid, coach["providerId"], pair_regs[1], "owner") is None
    [dave_pid] = await _db.db.query("SELECT player_id AS p FROM event_registrations WHERE id = $1", [pair_regs[1]])
    await _db.db.query("UPDATE clients SET status = 'active' WHERE provider_id = $1 AND player_id = $2", [coach["providerId"], dave_pid["p"]])
    await _db.db.query("UPDATE users SET avatar_url = '/uploads/dave.png' WHERE id = (SELECT user_id FROM players WHERE id = $1)", [dave_pid["p"]])
    assert await registration_partner_photo(_db.db, coach["userId"], coach["providerId"], pair_regs[0], "host") == "/uploads/dave.png"
    _ = api
    _ = teacher


async def test_order_owed_sums_owing_siblings(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex")
    made = await _world.camp(teacher, methods=["venmo"], audience="juniors", options=[{"label": "Only", "priceCents": 10000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim")]
    for kid in kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in kids], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [reg] = [r["id"] for r in signed.json()["registrations"][:1]]
    owed = await registration_order_owed(_db.db, reg)
    assert owed is not None
    assert owed["cents"] == 20000
    assert "Mia" in owed["players"] and "Leo" in owed["players"]
    sam = await _world.player("Sam Lee")
    zoe = await _world.junior(sam, "Zoe Lee", _world.current_year() - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [zoe["id"]])
    lone = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": zoe["id"], "photoConsent": True, "method": "venmo"},
    )
    assert lone.status_code in (200, 201), lone.text[:200]
    assert await registration_order_owed(_db.db, lone.json()["registration"]["id"]) is None
    _ = teacher
