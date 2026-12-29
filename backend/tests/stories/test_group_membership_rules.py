import json

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_group_membership import _connect, _convo, _crew, _make_group


async def test_hitter_can_create_and_list_groups(api: httpx.AsyncClient) -> None:
    hitter = await world.hitter("Holly Hitter")
    friend = await world.player("Friend of Holly")
    await _connect(hitter["userId"], friend["userId"])
    seen = await api.get("/v1/threads/groups/people", headers=await on_the_phone(hitter))
    assert seen.status_code == 200, seen.text[:200]
    assert [p["userId"] for p in seen.json()["people"]] == [friend["userId"]]
    made = await api.post("/v1/threads/groups", headers=await on_the_phone(hitter), json={"name": "Saturday crew", "userIds": [friend["userId"]]})
    assert made.status_code == 201, made.text[:200]
    assert (await _convo(made.json()["threadId"]))["owner"] == hitter["userId"]


async def test_read_thread_nulls_for_adult_groups(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[0]))
    assert seen.status_code == 200, seen.text[:200]
    thread = seen.json()["thread"]
    assert thread["replyPrivately"] is None
    assert thread["bookThemIn"] is None
    assert thread["canBlock"] is False
    assert thread["cantSend"] is None
    assert thread["subtitle"] is None


async def test_read_and_list_payloads_carry_profiles_only_for_real_shown(api: httpx.AsyncClient) -> None:

    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(admin), json={"body": "Hi all"})
    assert sent.status_code == 201, sent.text[:200]
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[0]))
    assert read.status_code == 200, read.text[:200]
    listed = await api.get("/v1/threads", headers=await on_the_phone(people[0]))
    assert listed.status_code == 200, listed.text[:200]
    members = await api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(people[0]))
    assert members.status_code == 200, members.text[:200]
    assert "usr_" not in json.dumps(listed.json()["items"])
    [message] = [m for m in read.json()["messages"] if m["body"] == "Hi all"]
    assert message["senderShownAs"] == "real"
    assert message["senderProfile"] == {"type": "account", "userId": admin["userId"]}
    rows = {m["label"]: m for m in members.json()["members"]}
    assert rows["Alex Rivera"]["profile"] == {"type": "account", "userId": admin["userId"]}
    assert all("userId" not in m for m in members.json()["members"])
    assert all(m["profile"] is None for m in members.json()["members"] if m["shownAs"] == "alias")


async def test_admin_leave_breaks_member_since_ties_by_user_id(api: httpx.AsyncClient) -> None:

    crew = await _crew(2)
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    low, high = sorted([people[0]["userId"], people[1]["userId"]])
    await db.db.query(
        "UPDATE conversation_members SET member_since = '2026-01-01T00:00:00Z' WHERE conversation_id = $1 AND user_id = ANY($2)", [thread_id, [low, high]]
    )
    assert (await api.post(f"/v1/threads/{thread_id}/leave", headers=keyed(await on_the_phone(admin)), json={})).status_code == 204
    assert (await _convo(thread_id))["owner"] == low
