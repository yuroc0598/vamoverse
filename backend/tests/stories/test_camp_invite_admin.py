from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.stories import people
from tests.stories.conftest import keyed


async def _invited(api: httpx.AsyncClient) -> dict:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await people.make_camp(api, coach, ["venmo"], audience="juniors", capacity=4)
    parent = await world.player("Dave Rivera")

    asked = await request_connection(_db.db, parent, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    kid = await world.junior(parent, "Leo Kim", int(world.today()[:4]) - 11)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    made = await api.post(
        f"/v1/host/events/{camp['event_id']}/options/{camp['option_id']}/invites",
        headers={**keyed(coach), "Idempotency-Key": uuid4().hex},
        json={"playerId": kid["id"]},
    )
    assert made.status_code in (200, 201), made.text[:300]
    return {"teacher": teacher, "coach": coach, **camp, "registration_id": made.json()["registrationId"]}


async def test_remind_then_remind_again_is_refused(api: httpx.AsyncClient) -> None:
    found = await _invited(api)
    first = await api.post(
        f"/v1/host/registrations/{found['registration_id']}/remind-invite", headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex}, json={}
    )
    assert first.status_code == 200, first.text[:300]
    assert first.json()["message"] == "Reminder sent to Leo."
    twice = await api.post(
        f"/v1/host/registrations/{found['registration_id']}/remind-invite", headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex}, json={}
    )
    assert (twice.status_code, twice.json()["error"]["details"]["reason"]) == (409, "reminded_today")


async def test_remind_and_cancel_of_a_signed_up_invite_are_refused(api: httpx.AsyncClient) -> None:
    found = await _invited(api)
    await _db.db.query("UPDATE event_registrations SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [found["registration_id"]])
    reminded = await api.post(
        f"/v1/host/registrations/{found['registration_id']}/remind-invite", headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex}, json={}
    )
    assert (reminded.status_code, reminded.json()["error"]["details"]["reason"]) == (409, "not_invited")
    cancelled = await api.post(
        f"/v1/host/registrations/{found['registration_id']}/cancel-invite", headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex}, json={}
    )
    assert (cancelled.status_code, cancelled.json()["error"]["details"]["reason"]) == (409, "not_invited")


async def test_cancel_phone_invite_by_stranger_is_refused(api: httpx.AsyncClient) -> None:
    found = await _invited(api)
    await _db.db.query("UPDATE users SET phone = '+14155550199', phone_verified_at = now() WHERE id = $1", [found["teacher"]["userId"]])
    sent = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/phone-invites",
        headers=keyed(found["coach"]),
        json={"phone": "+14155550100"},
    )
    assert sent.status_code in (200, 201), sent.text[:300]
    invite_id = sent.json()["inviteId"]
    assert invite_id is not None
    _other_teacher, other_coach = await people.coach("Coach Zoe")
    refused = await api.post(f"/v1/host/event-invites/{invite_id}/cancel", headers={**keyed(other_coach), "Idempotency-Key": uuid4().hex}, json={})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "not_organizer")
    done = await api.post(f"/v1/host/event-invites/{invite_id}/cancel", headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex}, json={})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["message"] == "Invite cancelled."
    assert await _db.db.query("SELECT invite_id FROM event_phone_invites WHERE invite_id = $1", [invite_id]) == []


async def test_cancel_camp_invite_keeps_a_shared_lesson_invite(api: httpx.AsyncClient) -> None:
    found = await _invited(api)
    coach = found["coach"]
    number = "+14155550100"
    sent = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/phone-invites",
        headers=keyed(found["coach"]),
        json={"phone": number},
    )
    assert sent.status_code in (200, 201), sent.text[:300]
    invite_id = sent.json()["inviteId"]
    assert invite_id is not None
    made = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach),
        json={
            "kind": "private",
            "title": "Solo",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "audience": "adults",
            "startDate": world.in_days(20),
            "startTime": "19:00",
            "durationMinutes": 60,
            "forPhone": number,
            "forName": "Jo Park",
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    done = await api.post(f"/v1/host/event-invites/{invite_id}/cancel", headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex}, json={})
    assert done.status_code == 200, done.text[:300]
    assert await _db.db.query("SELECT invite_id FROM event_phone_invites WHERE invite_id = $1", [invite_id]) == []
    assert await _db.db.query("SELECT id FROM client_invites WHERE id = $1", [invite_id]) != []
