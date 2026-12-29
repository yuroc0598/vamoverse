from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.accounts.types import Actor
from app.domains.connections.service.connections import accept_request, request_connection
from app.domains.events.service.links import registration_path
from tests import world
from tests.api.people import on_the_phone


async def _connected(teacher: Actor, person: Actor) -> None:
    asked = await request_connection(db.db, person, teacher["userId"], None)
    await accept_request(db.db, teacher, asked["requestId"])


async def _player_of(person: Actor) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [person["userId"]])
    return row["id"]


async def _invite(api: httpx.AsyncClient, teacher: Actor, camp: Any, player_id: str) -> str:
    headers = {**await on_the_phone(teacher), "Idempotency-Key": uuid4().hex}
    path = f"/v1/host/events/{camp['event']['id']}/options/{camp['options'][0]['id']}/invites"
    sent = await api.post(path, headers=headers, json={"playerId": player_id})
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["registrationId"]


async def _in_play(api: httpx.AsyncClient, person: Actor) -> dict[str, Any]:
    [card] = (await api.get("/v1/search", headers=await on_the_phone(person), params={"what": "camp"})).json()["sessions"]
    return card


async def _on_the_schedule(api: httpx.AsyncClient, person: Actor, slug: str) -> str | None:
    [event] = (await api.get(f"/v1/coaches/{slug}/schedule", headers=await on_the_phone(person))).json()["events"]
    return event["mine"]


async def _told(person: Actor) -> list[tuple[str, str, str]]:
    rows = await db.db.query("SELECT title, body, link FROM notifications WHERE user_id = $1 AND kind = 'invite.event' ORDER BY id", [person["userId"]])
    return [(row["title"], row["body"], row["link"]) for row in rows]


@pytest.mark.parametrize("for_child", [False, True])
async def test_an_invite_to_the_last_spot_of_a_camp_is_told_and_shown(api: httpx.AsyncClient, for_child: bool) -> None:
    teacher, family, stranger = await world.coach(), await world.player("Dave Kim"), await world.player("Priya Shah")
    await db.db.query("UPDATE providers SET safety_status = 'verified'")
    await _connected(teacher, family)
    name = "Leo Kim" if for_child else "Dave Kim"
    player_id = (await world.junior(family, name, world.current_year() - 11))["id"] if for_child else await _player_of(family)
    camp = await world.camp(teacher, title="Serve Camp", audience="all", capacity=1)
    invite = await _invite(api, teacher, camp, player_id)

    card = await _in_play(api, family)
    [shown] = card["invitedPlayers"]
    assert (card["invited"], card["booked"], card["offeredPlayers"]) == (True, False, [])
    assert (shown["playerId"], shown["name"], shown["bookingId"], shown["registrationId"]) == (player_id, name, None, invite)
    assert shown["inviteLink"] == f"/r/{invite}"
    assert shown["holdText"].startswith("Confirm by ")
    assert (await _in_play(api, stranger))["invited"] is False

    [coach] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    assert await _on_the_schedule(api, family, coach["slug"]) == "invited"
    [listed] = (await api.get(f"/v1/coaches/{coach['slug']}", headers=await on_the_phone(family))).json()["camps"]
    assert (listed["invited"], listed["invitedPlayers"]) == (True, [shown])
    title = "Alex Rivera invited you to Serve Camp" + (" for Leo" if for_child else "")
    assert await _told(family) == [(title, f"Serve Camp is holding a spot for {name}. Sign up when ready.", registration_path(invite))]
    assert await _told(stranger) == []

    headers = {**await on_the_phone(family), "Idempotency-Key": uuid4().hex}
    declined = await api.post(f"/v1/registrations/{invite}/decline", headers=headers, json={})
    assert declined.is_success, declined.text[:300]
    card = await _in_play(api, family)
    assert (card["invited"], card["invitedPlayers"]) == (False, [])
    assert await _on_the_schedule(api, family, coach["slug"]) is None


async def test_an_invite_that_ran_out_no_longer_shows(api: httpx.AsyncClient) -> None:
    teacher, maya = await world.coach(), await world.player()
    await _connected(teacher, maya)
    camp = await world.camp(teacher, capacity=1)
    invite = await _invite(api, teacher, camp, await _player_of(maya))
    await db.db.query("UPDATE event_registrations SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [invite])
    [coach] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    assert await _on_the_schedule(api, maya, coach["slug"]) is None
    assert (await _in_play(api, maya))["invited"] is False
