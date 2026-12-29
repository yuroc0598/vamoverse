from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_signup_bad_option_and_unmanaged_player(api: httpx.AsyncClient) -> None:

    teacher, _headers, maya, event_id, option_id, _reg = await money.camp_world(api, methods=["venmo"])
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    base = {**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}
    bad = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=base,
        json={"optionId": "opt_missing", "playerId": player["id"], "photoConsent": True, "method": "card"},
    )
    assert bad.status_code == 404

    dave = await _world.player("Dave Kim")
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    dup_body = {
        "entries": [{"playerId": player["id"], "optionId": option_id}, {"playerId": dave_player["id"], "optionId": option_id}],
        "photoConsent": True,
        "method": "card",
    }
    dup = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json=dup_body,
    )
    assert dup.status_code == 403
    assert dup.json()["error"]["code"] == "forbidden"
    _ = teacher


async def test_family_order_and_access_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "match",
                "locationName": "Central Park Courts",
                "title": "Doubles Night",
                "audience": "juniors",
                "capacity": 8,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Doubles", "priceCents": 2000, "capacity": 8, "division": {"format": "doubles", "gender": "open"}}],
            }
        ),
    )
    event_id = draft["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])

    maya = await _world.player("Maya Chen")
    kids = [await _world.junior(maya, name, _world.current_year() - 10) for name in ("Ava Chen", "Ben Chen")]
    for kid in kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    dave = await _world.player("Dave Kim")
    order = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"playerId": kid["id"], "optionId": option["id"], "lookingForPartner": True} for kid in kids],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert order.status_code == 400
    assert order.json()["error"]["details"]["reason"] == "partner_invalid"
    single = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kids[0]["id"], "photoConsent": True, "method": "venmo", "partner": {"lookingForPartner": True}},
    )
    assert single.status_code in (200, 201), single.text[:200]
    [reg_id] = [r["id"] for r in single.json()["registrations"]]
    stranger = await api.post(f"/v1/registrations/{reg_id}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert stranger.status_code in (403, 404)
    _ = teacher


async def test_order_into_full_camp_refused(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    made = await _world.camp(
        teacher, title="Tiny Camp", methods=["venmo"], capacity=1, audience="juniors", options=[{"label": "Only", "priceCents": 10000, "capacity": 1}]
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim", "Ava Kim")]
    for kid in kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    auth = keyed(await on_the_phone(dave))
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kids[0]["id"], "photoConsent": True, "method": "venmo"},
    )
    assert first.status_code in (200, 201), first.text[:200]
    full = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"playerId": kids[1]["id"], "optionId": option["id"]}, {"playerId": kids[2]["id"], "optionId": option["id"]}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert full.status_code == 409
    assert full.json()["error"]["details"]["reason"] == "not_enough_spots"


async def test_family_access_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Family Camp",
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
    [day] = await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 LIMIT 1", [event_id])
    maya = await _world.player("Maya Chen")
    [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    stranger = await _world.player("Zed Shaw")
    [zpid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [stranger["userId"]])
    twice = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [
                {"playerId": pid["id"], "optionId": option["id"]},
                {"playerId": zpid["id"], "optionId": option["id"]},
            ],
            "partner": {"lookingForPartner": True},
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert twice.status_code == 400, twice.text[:200]
    assert twice.json()["error"]["details"]["reason"] == "partner_invalid"
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:200]
    reg_id = signed.json()["registration"]["id"]
    host = dict(auth)
    for path in ("checkout", "pay-balance", "cancel", "mark-sent"):
        body = {"method": "venmo"} if path == "mark-sent" else {}
        denied = await api.post(f"/v1/registrations/{reg_id}/{path}", headers={**host, "Idempotency-Key": uuid4().hex}, json=body)
        assert denied.status_code == 403, denied.text[:200]
        assert denied.json()["error"]["details"]["reason"] == "not_allowed"
    day_denied = await api.post(f"/v1/registrations/{reg_id}/days/{day['id']}/cancel", headers={**host, "Idempotency-Key": uuid4().hex}, json={})
    assert day_denied.status_code == 403, day_denied.text[:200]
    assert day_denied.json()["error"]["details"]["reason"] == "not_allowed"
    _ = stranger
    _ = teacher


async def test_signup_schema_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Schema Camp",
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
    headers = {**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}
    no_waiver = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=headers,
        json={
            "optionId": option["id"],
            "playerId": pid["id"],
            "photoConsent": True,
            "method": "venmo",
            "waiver": {"waiverId": "wvr_missing", "signatureName": "Maya Chen", "agree": False},
        },
    )
    assert no_waiver.status_code == 422, no_waiver.text[:300]
    assert "Agree to the waiver" in no_waiver.text
    empty = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={"photoConsent": True, "method": "venmo"},
    )
    assert empty.status_code == 422, empty.text[:300]
    assert "players_required" in empty.text
    dupe = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={
            "photoConsent": True,
            "method": "venmo",
            "entries": [{"playerId": pid["id"], "optionId": option["id"]}, {"playerId": pid["id"], "optionId": option["id"]}],
        },
    )
    assert dupe.status_code == 422, dupe.text[:300]
    assert "players_repeated" in dupe.text
    _ = teacher
