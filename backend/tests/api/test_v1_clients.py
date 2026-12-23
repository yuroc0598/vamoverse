from uuid import uuid4

import httpx

from app.core import db
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone

CLIENTS = "/v1/coach/clients"
INVITES = "/v1/coach/client-invites"
GROUPS = "/v1/coach/groups"
COACHES = "/v1/me/coaches"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _client_of(coach: dict, player: dict) -> str:
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    [plrow] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
    await join_coach(player, prow["code"], plrow["id"])
    return plrow["id"]


async def test_a_coach_keeps_a_client_list(api: httpx.AsyncClient) -> None:
    other = await on_the_phone(await world.coach())
    player = await world.player("Robin Client")
    teacher = await world.coach("Coach List")
    headers = await on_the_phone(teacher)
    player_id = await _client_of(teacher, player)
    listed = (await api.get(CLIENTS, headers=headers)).json()
    assert [row["playerId"] for row in listed["items"]] == [player_id]
    found = (await api.post(f"{CLIENTS}/search", headers=headers, json={"search": "robin"})).json()
    assert [row["playerId"] for row in found["items"]] == [player_id]
    assert (await api.post(f"{CLIENTS}/search", headers=headers, json={"search": "nobody here"})).json()["items"] == []
    page = (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()
    assert page["playerId"] == player_id
    assert (await api.patch(f"{CLIENTS}/{player_id}", headers=headers, json={"note": "  Strong forehand  "})).status_code == 204
    assert (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()["notes"] == "Strong forehand"
    assert (await api.patch(f"{CLIENTS}/{player_id}", headers=headers, json={"status": "archived"})).status_code == 204
    assert (await api.get(CLIENTS, headers=headers)).json()["items"] == []
    assert [row["playerId"] for row in (await api.get(CLIENTS, headers=headers, params={"includeArchived": "true"})).json()["items"]] == [player_id]
    assert (await api.delete(f"{CLIENTS}/{player_id}", headers=headers)).status_code == 204
    assert [row["status"] for row in (await api.get(CLIENTS, headers=headers, params={"includeArchived": "true"})).json()["items"]] == ["archived"]
    assert (await api.get(CLIENTS, headers=other)).json()["items"] == []


async def test_invited_contacts_wait_their_turn(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    added = (await api.post(INVITES, headers=_new(coach), json={"contacts": [{"name": "Maya Chen", "email": "maya@example.com"}]})).json()
    assert (added["added"], added["duplicates"]) == (1, 0)
    again = (await api.post(INVITES, headers=_new(coach), json={"text": "Maya Chen, maya@example.com"})).json()
    assert (again["added"], again["duplicates"]) == (0, 1)
    preview = (await api.post(f"{INVITES}/preview", headers=coach, json={"text": "Sam Lee\t(415) 555-0100\nJust A Name"})).json()
    assert ([row["name"] for row in preview["rows"]], preview["skipped"]) == (["Sam Lee"], ["Just A Name"])
    pending = (await api.get(INVITES, headers=coach)).json()["items"]
    assert len(pending) == 1
    assert (await api.delete(f"{INVITES}/{pending[0]['id']}", headers=coach)).status_code == 204
    assert (await api.get(INVITES, headers=coach)).json()["items"] == []


async def test_a_coach_groups_players(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    player = await world.player("Gus Group")
    [plrow] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
    await _client_of(teacher, player)
    made = (await api.post(GROUPS, headers=_new(coach), json={"name": "Saturday drills", "playerIds": [plrow["id"]]})).json()
    assert (made["groupId"][:4], bool(made["threadId"])) == ("grp_", True)
    person = (await api.get(f"/v1/coach/players/{plrow['id']}", headers=coach)).json()
    assert (person["playerId"], person["removed"]) == (plrow["id"], False)
    renamed = await api.patch(f"{GROUPS}/{made['groupId']}", headers=coach, json={"name": "Sunday crew"})
    assert renamed.status_code == 204
    assert (await api.post(f"{GROUPS}/{made['groupId']}/members/remove", headers=_new(coach), json={"playerIds": [plrow["id"]]})).status_code == 204
    assert (await api.post(f"{GROUPS}/{made['groupId']}/members", headers=_new(coach), json={"playerIds": [plrow["id"]]})).status_code == 204
    assert (await api.delete(f"{GROUPS}/{made['groupId']}", headers=coach)).status_code == 204


async def test_invites_bring_people_to_lessons(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    page = (await api.get("/v1/coach/invite-page", headers=coach)).json()
    assert (page["inviteUrl"].startswith("http"), page["pending"]) == (True, [])
    player = await world.player("Ivy Invite")
    player_id = await _client_of(teacher, player)
    targets = (await api.get(f"{CLIENTS}/{player_id}/invite-targets", headers=coach)).json()
    assert targets["player"]["id"] == player_id
    offer = await world.lesson(teacher)
    sent = (await api.post("/v1/coach/invites", headers=_new(coach), json={"playerIds": [player_id], "offeringId": offer["offering"]["id"]})).json()
    assert sent["sent"] >= 0
    texted = (await api.post("/v1/coach/text-invites", headers=_new(coach), json={"people": [{"name": "Jo", "phone": "+14155550005"}]})).json()
    assert (texted["invited"], texted["texted"]) == (1, 1)


async def test_people_join_and_leave_coaches(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Join")
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    player = await on_the_phone(await world.player("Joe Joiner"))
    joined = (await api.post(COACHES, headers=_new(player), json={"code": prow["code"]})).json()
    assert (joined["providerName"], joined["invitedLessons"], joined["invitedEvents"]) == ("Coach Join", 0, 0)
    mine = (await api.get(COACHES, headers=player)).json()["items"]
    assert [row["providerId"] for row in mine] == [teacher["providerId"]]
    assert (await api.delete(f"{COACHES}/{teacher['providerId']}", headers=player)).status_code == 204
    assert (await api.get(COACHES, headers=player)).json()["items"] == []
