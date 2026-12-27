from uuid import uuid4

import httpx

from tests import world
from tests.api.people import on_the_phone

FOLLOWS = "/v1/follows"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_follow_lists_counts_profile_and_unfollow(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Rivera")
    player = await world.player("Maya Chen")
    mine, theirs = await on_the_phone(player), await on_the_phone(coach)
    first = await api.post(FOLLOWS, headers=_new(mine), json={"userId": coach["userId"]})
    assert (first.status_code, first.json()["following"], first.json()["connected"]) == (201, True, False)
    repeat = await api.post(FOLLOWS, headers=_new(mine), json={"userId": coach["userId"]})
    assert (repeat.status_code, repeat.json()["connected"]) == (200, False)
    back = await api.post(FOLLOWS, headers=_new(theirs), json={"userId": player["userId"]})
    assert back.json()["connected"] is True
    following = (await api.get(f"{FOLLOWS}/following", headers=mine)).json()["items"]
    assert [p["userId"] for p in following] == [coach["userId"]]
    followers = (await api.get(f"{FOLLOWS}/followers", headers=theirs)).json()["items"]
    assert [(p["userId"], p["following"], p["isNew"], p["connected"]) for p in followers] == [(player["userId"], True, True, True)]
    connected = (await api.get(f"{FOLLOWS}/connected", headers=mine)).json()["items"]
    assert [p["userId"] for p in connected] == [coach["userId"]]
    assert (await api.get("/v1/me", headers=mine)).json()["follow"] == {"following": 1, "followers": 1, "connected": 1, "newFollowers": 1}
    profile = (await api.get(f"/v1/people/{coach['userId']}", headers=mine)).json()
    assert profile["follow"] == {"following": True, "followedBy": True, "connected": True}
    assert profile["followCounts"] == {"following": 1, "followers": 1}
    gone = await api.delete(f"{FOLLOWS}/{coach['userId']}", headers=mine)
    assert gone.status_code == 204
    assert (await api.get(f"{FOLLOWS}/connected", headers=mine)).json()["items"] == []
    assert (await api.get(f"/v1/people/{coach['userId']}", headers=mine)).json()["follow"]["connected"] is False


async def test_followers_order_and_seen(api: httpx.AsyncClient) -> None:
    me = await world.player("Zoe Bell")
    old = await world.player("Amy Fay")
    new = await world.player("Kim Ray")
    mine = await on_the_phone(me)
    await api.post(FOLLOWS, headers=_new(await on_the_phone(old)), json={"userId": me["userId"]})
    await api.post(FOLLOWS, headers=_new(await on_the_phone(new)), json={"userId": me["userId"]})
    await api.post(FOLLOWS, headers=_new(mine), json={"userId": new["userId"]})
    before = (await api.get(f"{FOLLOWS}/followers", headers=mine)).json()["items"]
    assert [(p["userId"], p["isNew"], p["following"]) for p in before] == [
        (new["userId"], True, True),
        (old["userId"], True, False),
    ]
    seen = await api.post(f"{FOLLOWS}/followers/seen", headers=mine)
    assert seen.status_code == 204
    after = (await api.get(f"{FOLLOWS}/followers", headers=mine)).json()["items"]
    assert [(p["userId"], p["isNew"], p["following"]) for p in after] == [
        (old["userId"], False, False),
        (new["userId"], False, True),
    ]
    assert (await api.get("/v1/me", headers=mine)).json()["follow"]["newFollowers"] == 0


async def test_follow_refuses_self_and_unknown(api: httpx.AsyncClient) -> None:
    player = await world.player("Maya Chen")
    mine = await on_the_phone(player)
    assert (await api.post(FOLLOWS, headers=_new(mine), json={"userId": player["userId"]})).status_code == 400
    assert (await api.post(FOLLOWS, headers=_new(mine), json={"userId": "usr_00000000000000000000000000000000"})).status_code == 404


async def test_request_maps_to_follow_and_accept_connects(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Rivera")
    player = await world.player("Maya Chen")
    asked = await api.post("/v1/connection-requests", headers=_new(await on_the_phone(player)), json={"userId": coach["userId"]})
    assert asked.status_code == 201
    profile = (await api.get(f"/v1/people/{coach['userId']}", headers=await on_the_phone(player))).json()
    assert profile["follow"] == {"following": True, "followedBy": False, "connected": False}
    assert profile["connection"] == "sent"
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_new(await on_the_phone(coach)))
    assert accepted.status_code == 201
    back = (await api.get(f"/v1/people/{player['userId']}", headers=await on_the_phone(coach))).json()
    assert back["follow"]["connected"] is True


async def test_profile_opens_past_privacy_but_blocked_cannot_follow(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Rivera")
    player = await world.player("Maya Chen")
    mine = await on_the_phone(player)
    hidden = await api.patch(
        "/v1/me/privacy",
        headers=await on_the_phone(coach),
        json={"findByName": "none", "findByUsername": "none", "findByPhone": "none", "findByEmail": "none"},
    )
    assert hidden.status_code == 200
    opened = await api.get(f"/v1/people/{coach['userId']}", headers=mine)
    assert (opened.status_code, opened.json()["name"]) == (200, coach["displayName"])
    followed = await api.post(FOLLOWS, headers=_new(mine), json={"userId": coach["userId"]})
    assert followed.status_code == 201
    asked = await api.post("/v1/connection-requests", headers=_new(mine), json={"userId": coach["userId"]})
    blocked = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/block", headers=_new(await on_the_phone(coach)))
    assert blocked.status_code == 204
    assert (await api.get(f"/v1/people/{coach['userId']}", headers=mine)).status_code == 200
    assert (await api.post(FOLLOWS, headers=_new(mine), json={"userId": coach["userId"]})).status_code == 403
    assert (await api.get(f"{FOLLOWS}/following", headers=mine)).json()["items"] == []


async def test_me_badge_counts_new_follower_until_seen(api: httpx.AsyncClient) -> None:
    alex = await world.player("Alex Badge")
    jordan = await world.player("Jordan Follows")
    mine, theirs = await on_the_phone(alex), await on_the_phone(jordan)

    def _me_badge(session: dict) -> int | None:
        return next(tab for tab in session["tabs"] if tab["key"] == "me")["badge"]

    assert _me_badge((await api.get("/v1/auth/session", headers=mine)).json()) is None
    assert (await api.post(FOLLOWS, headers=_new(theirs), json={"userId": alex["userId"]})).status_code == 201
    assert _me_badge((await api.get("/v1/auth/session", headers=mine)).json()) == 1
    assert (await api.post(f"{FOLLOWS}/followers/seen", headers=mine)).status_code == 204
    assert _me_badge((await api.get("/v1/auth/session", headers=mine)).json()) is None
