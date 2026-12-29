from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def _camp(api: httpx.AsyncClient, **changes) -> tuple[dict, str, str]:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    wish = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Edge Camp",
        "audience": "juniors",
        "capacity": 8,
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["venmo"],
        "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        "options": [{"label": "Only", "priceCents": 10000, "capacity": 8}],
    }
    draft = await host_events.create_event(_db.db, teacher["providerId"], teacher, NewEvent.model_validate({**wish, **changes}))
    event_id = draft["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    return teacher, event_id, option["id"]


async def _junior(parent: dict, name: str) -> dict:
    kid = await _world.junior(parent, name, int(_world.today()[:4]) - 11)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    return kid


async def test_signup_to_draft_is_refused(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex")
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": "Draft Camp",
                "audience": "juniors",
                "capacity": 8,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Only", "priceCents": 10000}],
            }
        ),
    )
    event_id = draft["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kid = await _junior(dave, "Mia Kim")
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code == 403
    assert signed.json()["error"]["details"]["reason"] == "not_published"


async def test_signup_without_guardian_consent_refused(api: httpx.AsyncClient) -> None:

    teacher, event_id, option_id = await _camp(api)
    dave = await _world.player("Dave Kim")
    kid = await _junior(dave, "Mia Kim")
    await _db.db.query("UPDATE guardian_consents SET revoked_at = now() WHERE player_id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code == 403
    assert signed.json()["error"]["details"]["reason"] == "consent_missing"
    _ = teacher


async def test_adult_into_juniors_camp_ineligible(api: httpx.AsyncClient) -> None:

    teacher, event_id, option_id = await _camp(api)
    dave = await _world.player("Dave Kim")
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": dave_player["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code == 403
    assert signed.json()["error"]["details"]["reason"] == "audience_juniors"
    _ = teacher


async def test_partner_on_singles_refused(api: httpx.AsyncClient) -> None:

    teacher, event_id, option_id = await _camp(api)
    dave = await _world.player("Dave Kim")
    kid = await _junior(dave, "Mia Kim")
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "venmo", "partner": {"lookingForPartner": True}},
    )
    assert signed.status_code == 400
    assert signed.json()["error"]["details"]["reason"] == "partner_invalid"
    _ = teacher


async def test_invite_for_another_member_refused(api: httpx.AsyncClient) -> None:

    teacher, event_id, option_id = await _camp(api)
    dave = await _world.player("Dave Kim")
    kid = await _junior(dave, "Mia Kim")
    await _db.db.query(
        "INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents,"
        " payment_status, photo_consent, offer_expires_at) VALUES ($1, $2, $3, $4, $5, 'Mia Kim', $6, 'invited', 10000,"
        " 'none', false, now() + interval '7 days')",
        [f"reg_{uuid4().hex[:12]}", event_id, option_id, teacher["providerId"], kid["id"], teacher["userId"]],
    )
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code == 403
    assert signed.json()["error"]["details"]["reason"] == "invite_not_yours"
    _ = teacher


async def test_waiver_consent_required_and_versioned(api: httpx.AsyncClient) -> None:

    teacher, event_id, option_id = await _camp(api, waiver_body="Play safe.")
    dave = await _world.player("Dave Kim")
    kid = await _junior(dave, "Mia Kim")
    bare = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert bare.status_code == 400
    assert bare.json()["error"]["details"]["reason"] == "waiver_required"
    [waiver] = await _db.db.query("SELECT id FROM event_waivers WHERE event_id = $1 ORDER BY version DESC LIMIT 1", [event_id])
    stale = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={
            "optionId": option_id,
            "playerId": kid["id"],
            "photoConsent": True,
            "method": "venmo",
            "waiver": {"waiverId": "wvr_old", "signatureName": "Dave Kim", "agree": True},
        },
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["details"]["reason"] == "waiver_outdated"
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={
            "optionId": option_id,
            "playerId": kid["id"],
            "photoConsent": True,
            "method": "venmo",
            "waiver": {"waiverId": waiver["id"], "signatureName": "Dave Kim", "agree": True},
        },
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    _ = teacher


async def test_order_batch_names_the_kid_who_cannot_join(api: httpx.AsyncClient) -> None:

    teacher, event_id, option_id = await _camp(api, age_min=10, age_max=14)
    dave = await _world.player("Dave Kim")
    mia = await _junior(dave, "Mia Kim")
    leo = await _world.junior(dave, "Leo Kim", int(_world.today()[:4]) - 5)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [leo["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"playerId": mia["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert signed.status_code == 403
    assert "Leo" in signed.json()["error"]["message"]
    assert signed.json()["error"]["details"]["playerId"] == leo["id"]
    ghost = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"playerId": mia["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": "eop_missing"}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert ghost.status_code == 404
    assert "Leo" in ghost.json()["error"]["message"]
    assert ghost.json()["error"]["details"]["playerId"] == leo["id"]
    _ = teacher


async def test_repeated_signup_returns_the_existing_one(api: httpx.AsyncClient) -> None:

    teacher, event_id, option_id = await _camp(api)
    dave = await _world.player("Dave Kim")
    kid = await _junior(dave, "Mia Kim")
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert first.status_code in (200, 201), first.text[:200]
    second = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert second.status_code in (200, 201), second.text[:200]
    assert second.json()["registration"]["id"] == first.json()["registration"]["id"]
    assert second.json()["message"] == "Already signed up."
    _ = teacher
