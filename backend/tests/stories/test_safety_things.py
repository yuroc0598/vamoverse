import re

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, onboard_coach, onboard_player, signup
from tests.stories.safety_worlds import get, post

PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="


async def test_stranger_disconnect_leaves_the_grant_connected(api: httpx.AsyncClient, database: db.Db, env: None) -> None:
    maya = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    sam = await onboard_player(api, await signup(api, fresh_phone(), "Sam Okafor"), "Sam Okafor")
    [me] = (await api.get("/v1/players", headers=maya)).json()["items"]
    await db.db.query(
        "INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'claude', 'Claude', $2, $3)",
        [me["userId"], ["read", "write"], ["player"]],
    )
    before = (await api.get("/v1/ai-agents", headers=maya)).json()
    gone = await api.delete("/v1/ai-agents/claude", headers=sam)
    assert gone.status_code == 200, gone.text[:200]
    assert gone.json() == {"revoked": False, "notice": None}
    assert (await api.get("/v1/ai-agents", headers=maya)).json() == before
    assert [g for g in before["items"] if g["clientId"] == "claude" and g["state"] == "connected"]


async def test_stranger_client_invite_remove_leaves_the_invite_listed(api: httpx.AsyncClient, database: db.Db, env: None) -> None:
    coach = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    ben = await onboard_coach(api, await signup(api, fresh_phone(), "Ben Carter"), "Ben Carter")
    made = await post(api, "/v1/coach/client-invites", coach, {"contacts": [{"name": "Zed Guest", "phone": "+14155550097"}]})
    assert made["added"] == 1, made
    before = await get(api, "/v1/coach/client-invites", coach)
    invite = next(i for i in before["items"] if i.get("name") == "Zed Guest")
    gone = await api.delete(f"/v1/coach/client-invites/{invite['id']}", headers=ben)
    assert gone.status_code == 204, gone.text[:200]
    assert await get(api, "/v1/coach/client-invites", coach) == before


async def test_stranger_client_context_is_null_for_a_real_client(api: httpx.AsyncClient, database: db.Db, env: None) -> None:
    coach = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    ben = await onboard_coach(api, await signup(api, fresh_phone(), "Ben Carter"), "Ben Carter")
    pal = await onboard_player(api, await signup(api, fresh_phone(), "Robin Hale"), "Robin Hale")
    await api.patch("/v1/coach/settings", headers=ben, json={"privateMinutes": 60})
    [person] = (await api.get("/v1/players", headers=pal)).json()["items"]
    code = re.search(r"invite=([0-9a-f]+)", (await get(api, "/v1/coach/invite-page", ben))["inviteUrl"]).group(1)
    await post(api, "/v1/me/coaches", pal, {"code": code, "playerId": person["id"]})
    seen = await api.get(f"/v1/coach/client-context/{person['userId']}", headers=coach)
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["client"] is None
    own = await api.get(f"/v1/coach/client-context/{person['userId']}", headers=ben)
    assert own.status_code == 200, own.text[:200]
    assert own.json()["client"] is not None


async def test_stranger_read_position_leaves_every_row_unchanged(api: httpx.AsyncClient, database: db.Db, env: None) -> None:
    maya = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    sam = await onboard_player(api, await signup(api, fresh_phone(), "Sam Okafor"), "Sam Okafor")
    ken = await onboard_player(api, await signup(api, fresh_phone(), "Ken Ito"), "Ken Ito")
    [other] = (await api.get("/v1/players", headers=sam)).json()["items"]
    request = (await post(api, "/v1/connection-requests", maya, {"userId": other["userId"]}))["requestId"]
    await post(api, f"/v1/connection-requests/{request}/accept", sam, {})
    thread = (await post(api, "/v1/threads", maya, {"userId": other["userId"]}))["threadId"]
    message = (await post(api, f"/v1/threads/{thread}/messages", maya, {"body": "Hi"}))["id"]
    first = await api.put(f"/v1/threads/{thread}/read-position", headers=maya, json={"throughMessageId": message})
    assert first.status_code == 204, first.text[:200]
    before = await db.db.query("SELECT user_id, last_read_at, marked_unread FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id", [thread])
    assert len(before) == 2
    refused = await api.put(f"/v1/threads/{thread}/read-position", headers=ken, json={"throughMessageId": message})
    assert refused.status_code in (403, 404), refused.text[:200]
    assert (
        await db.db.query("SELECT user_id, last_read_at, marked_unread FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id", [thread])
        == before
    )


async def test_member_unpin_is_refused_where_only_the_coach_may(api: httpx.AsyncClient, database: db.Db, env: None) -> None:
    coach = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    sam = await onboard_player(api, await signup(api, fresh_phone(), "Sam Okafor"), "Sam Okafor")
    ken = await onboard_player(api, await signup(api, fresh_phone(), "Ken Ito"), "Ken Ito")
    [member] = (await api.get("/v1/players", headers=ken)).json()["items"]
    await api.patch("/v1/coach/settings", headers=coach, json={"privateMinutes": 60})
    code = re.search(r"invite=([0-9a-f]+)", (await get(api, "/v1/coach/invite-page", coach))["inviteUrl"]).group(1)
    await post(api, "/v1/me/coaches", ken, {"code": code, "playerId": member["id"]})
    group = await post(api, "/v1/coach/groups", coach, {"name": "Crew", "playerIds": [member["id"]]})
    posted = await post(api, f"/v1/threads/{group['threadId']}/messages", coach, {"body": "Pin this"})
    pin = await post(api, f"/v1/threads/{group['threadId']}/pinned-messages", coach, {"messageId": posted["id"]})
    refused = await api.delete(f"/v1/threads/{group['threadId']}/pinned-messages/{pin['pinId']}", headers=sam)
    assert refused.status_code in (403, 404), refused.text[:200]
    details = await get(api, f"/v1/threads/{group['threadId']}/details", coach)
    assert pin["pinId"] in str(details)
