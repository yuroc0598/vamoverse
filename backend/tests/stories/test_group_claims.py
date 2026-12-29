import httpx
import pytest

from app.core import db, settings
from app.core.errors import AppError
from app.domains.chat.service import adult_group as groups
from app.domains.chat.service.members import leave_group
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import base_env


async def _connect(a: str, b: str) -> None:
    low, high = sorted([a, b])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])


def test_switch_defaults_on_and_parses_explicit_values(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ADULT_GROUPS_ENABLED", raising=False)
    settings.override({})
    try:
        assert settings.adult_groups_enabled() is True
        for off in ("false", "0", "off", "FALSE"):
            settings.override({"ADULT_GROUPS_ENABLED": off})
            assert settings.adult_groups_enabled() is False
        for on in ("true", "1", "on"):
            settings.override({"ADULT_GROUPS_ENABLED": on})
            assert settings.adult_groups_enabled() is True
    finally:
        settings.override(None)


async def test_switch_off_refuses_new_groups_and_keeps_old_ones_working(api: httpx.AsyncClient) -> None:
    admin = await world.player("Alex Rivera")
    friend = await world.player("Friend One")
    await _connect(admin["userId"], friend["userId"])
    made = await api.post("/v1/threads/groups", headers=await on_the_phone(admin), json={"name": "Saturday crew", "userIds": [friend["userId"]]})
    assert made.status_code == 201, made.text[:200]
    thread_id = made.json()["threadId"]
    settings.override({**base_env(), "ADULT_GROUPS_ENABLED": "off"})
    try:
        [before] = await db.db.query(
            "SELECT (SELECT count(*)::int FROM conversations WHERE kind = 'adult_group') AS groups, (SELECT count(*)::int FROM chat_group_requests) AS requests"
        )
        denied = await api.post("/v1/threads/groups", headers=await on_the_phone(admin), json={"name": "Never", "userIds": [friend["userId"]]})
        assert refusal(denied) == (403, "forbidden", "adult_groups_unavailable"), denied.text[:200]
        assert refusal(await api.get("/v1/threads/groups/people", headers=await on_the_phone(admin))) == (403, "forbidden", "adult_groups_unavailable")
        [after] = await db.db.query(
            "SELECT (SELECT count(*)::int FROM conversations WHERE kind = 'adult_group') AS groups, (SELECT count(*)::int FROM chat_group_requests) AS requests"
        )
        assert after == before
        sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(friend), json={"body": "still works"})
        assert sent.status_code == 201, sent.text[:200]
        assert (await api.put(f"/v1/threads/{thread_id}/name", headers=await on_the_phone(admin), json={"name": "Renamed"})).status_code == 200
        assert (await api.put(f"/v1/threads/{thread_id}/mode", headers=await on_the_phone(admin), json={"mode": "announcement"})).status_code == 200
    finally:
        settings.override(base_env())


async def test_create_claim_reused_payload_replays_and_closed_key_is_refused(database: db.Db) -> None:
    admin = await world.player("Alex Claims")
    friends = [await world.player(f"Claim Friend {i}") for i in (1, 2)]
    for friend in friends:
        await _connect(admin["userId"], friend["userId"])
    ids = [f["userId"] for f in friends]
    first = await groups.new_group(admin, {"requestId": "claim-1", "name": "Saturday crew", "userIds": ids})
    assert first["created"] is True
    again = await groups.new_group(admin, {"requestId": "claim-1", "name": "Saturday crew", "userIds": list(reversed(ids))})
    assert again == {"threadId": first["threadId"], "created": False}
    with pytest.raises(AppError) as reused:
        await groups.new_group(admin, {"requestId": "claim-1", "name": "Saturday crew", "userIds": ids[:1]})
    assert reused.value.code == "conflict" and reused.value.reason == "request_reused"
    with pytest.raises(AppError) as renamed:
        await groups.new_group(admin, {"requestId": "claim-1", "name": "Other name", "userIds": ids})
    assert renamed.value.reason == "request_reused"
    [count] = await db.db.query("SELECT count(*)::int AS n FROM conversations WHERE kind = 'adult_group'")
    assert count["n"] == 1
    await leave_group(db.db, admin, first["threadId"], None)
    with pytest.raises(AppError) as closed:
        await groups.new_group(admin, {"requestId": "claim-1", "name": "Saturday crew", "userIds": ids})
    assert closed.value.code == "conflict" and closed.value.reason == "request_closed"
    [count] = await db.db.query("SELECT count(*)::int AS n FROM conversations WHERE kind = 'adult_group'")
    assert count["n"] == 1


async def test_switch_off_add_refused_remove_leave_work(api: httpx.AsyncClient) -> None:
    admin = await world.player("Alex Rivera")
    friend = await world.player("Friend One")
    foe = await world.player("Friend Two")
    for person in (friend, foe):
        await _connect(admin["userId"], person["userId"])
    made = await api.post("/v1/threads/groups", headers=await on_the_phone(admin), json={"name": "Saturday crew", "userIds": [friend["userId"]]})
    assert made.status_code == 201, made.text[:200]
    thread_id = made.json()["threadId"]
    settings.override({**base_env(), "ADULT_GROUPS_ENABLED": "off"})
    try:
        [before] = await db.db.query(
            "SELECT (SELECT count(*)::int FROM conversations WHERE kind = 'adult_group') AS groups, (SELECT count(*)::int FROM conversation_members) AS members"
        )
        denied = await api.post(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin), json={"userIds": [foe["userId"]]})
        assert refusal(denied) == (403, "forbidden", "adult_groups_unavailable"), denied.text[:200]
        [after] = await db.db.query(
            "SELECT (SELECT count(*)::int FROM conversations WHERE kind = 'adult_group') AS groups, (SELECT count(*)::int FROM conversation_members) AS members"
        )
        assert after == before
        members = await api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin))
        ref = next(m["ref"] for m in members.json()["members"] if not m.get("me"))
        assert (await api.delete(f"/v1/threads/{thread_id}/members/{ref}", headers=await on_the_phone(admin))).status_code == 204
        assert (await api.post(f"/v1/threads/{thread_id}/leave", headers=await on_the_phone(admin), json={})).status_code == 204
    finally:
        settings.override(base_env())
