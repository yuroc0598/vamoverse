from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _camp(api: httpx.AsyncClient, audience: str = "juniors") -> dict:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await people.make_camp(api, coach, ["venmo"], audience=audience, capacity=4)
    return {"teacher": teacher, "coach": coach, **camp}


async def _connect(parent, teacher) -> None:

    asked = await request_connection(_db.db, parent, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])


async def _kid(parent) -> dict:
    kid = await world.junior(parent, "Leo Kim", int(world.today()[:4]) - 11)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    return kid


async def test_camp_invite_refusals(api: httpx.AsyncClient) -> None:
    found = await _camp(api)
    parent = await world.player("Dave Rivera")
    await _connect(parent, found["teacher"])
    kid = await _kid(parent)
    bad_option = await api.post(
        f"/v1/host/events/{found['event_id']}/options/eop_000000000000000000000000/invites",
        headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex},
        json={"playerId": kid["id"]},
    )
    assert bad_option.status_code == 404, bad_option.text[:200]
    assert bad_option.json()["error"]["code"] == "not_found"
    bad_player = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/invites",
        headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex},
        json={"playerId": "ply_000000000000000000000000"},
    )
    assert bad_player.status_code == 404, bad_player.text[:200]
    assert bad_player.json()["error"]["code"] == "not_found"
    grown = await world.player("Grown Adult")
    await _connect(grown, found["teacher"])
    refused = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/invites",
        headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex},
        json={"playerId": await people.player_id(grown["userId"])},
    )
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "audience_juniors")


async def test_double_invite_and_invite_of_signed_up(api: httpx.AsyncClient) -> None:
    found = await _camp(api)
    parent = await world.player("Dave Rivera")
    await _connect(parent, found["teacher"])
    kid = await _kid(parent)
    first = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/invites",
        headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex},
        json={"playerId": kid["id"]},
    )
    assert first.status_code in (200, 201), first.text[:300]
    twice = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/invites",
        headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex},
        json={"playerId": kid["id"]},
    )
    assert (twice.status_code, twice.json()["error"]["details"]["reason"]) == (409, "already_invited")
    await _db.db.query("UPDATE event_registrations SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [first.json()["registrationId"]])
    signed = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/invites",
        headers={**keyed(found["coach"]), "Idempotency-Key": uuid4().hex},
        json={"playerId": kid["id"]},
    )
    assert (signed.status_code, signed.json()["error"]["details"]["reason"]) == (409, "already_registered")


async def test_invite_by_another_coach_is_refused(api: httpx.AsyncClient) -> None:
    found = await _camp(api)
    parent = await world.player("Dave Rivera")
    await _connect(parent, found["teacher"])
    kid = await _kid(parent)
    _other_teacher, other_coach = await people.coach("Coach Zoe")
    refused = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/invites",
        headers={**keyed(other_coach), "Idempotency-Key": uuid4().hex},
        json={"playerId": kid["id"]},
    )
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "not_organizer")


async def test_invite_to_a_full_group_is_refused(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await people.make_camp(api, coach, ["venmo"], audience="juniors", capacity=1)
    first_parent = await world.player("Dave Rivera")
    await _connect(first_parent, teacher)
    first = await _kid(first_parent)
    made = await api.post(
        f"/v1/host/events/{camp['event_id']}/options/{camp['option_id']}/invites",
        headers={**keyed(coach), "Idempotency-Key": uuid4().hex},
        json={"playerId": first["id"]},
    )
    assert made.status_code in (200, 201), made.text[:300]
    other_parent = await world.player("Sam Lee")
    await _connect(other_parent, teacher)
    second = await world.junior(other_parent, "Ava Lee", int(world.today()[:4]) - 11)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [second["id"]])
    signed = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(await on_the_phone(other_parent)),
        json={"optionId": camp["option_id"], "playerId": second["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    third_parent = await world.player("Eli Parent")
    await _connect(third_parent, teacher)
    third = await world.junior(third_parent, "Max Parent", int(world.today()[:4]) - 11)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [third["id"]])
    full = await api.post(
        f"/v1/host/events/{camp['event_id']}/options/{camp['option_id']}/invites",
        headers={**keyed(coach), "Idempotency-Key": uuid4().hex},
        json={"playerId": third["id"]},
    )
    assert (full.status_code, full.json()["error"]["details"]["reason"]) == (403, "group_full")
