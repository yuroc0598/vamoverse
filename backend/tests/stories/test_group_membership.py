import httpx

from app.core import db, ids
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from tests import world
from tests.api.people import delete_account, on_the_phone, refusal


async def _connect(a: str, b: str) -> None:
    low, high = sorted([a, b])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])


async def _crew(count: int = 3) -> dict:
    admin = await world.player("Alex Rivera")
    people = [await world.player(f"Friend {i}") for i in range(1, count + 1)]
    for person in people:
        await _connect(admin["userId"], person["userId"])
    return {"admin": admin, "people": people}


async def _make_group(api: httpx.AsyncClient, admin: dict, ids: list) -> str:
    made = await api.post("/v1/threads/groups", headers=await on_the_phone(admin), json={"name": "Saturday crew", "userIds": ids})
    assert made.status_code == 201, made.text[:200]
    assert made.json()["created"] is True
    return made.json()["threadId"]


async def _members(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> list:
    listed = await api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(viewer))
    assert listed.status_code == 200, listed.text[:200]
    return listed.json()["members"]


async def _counts() -> dict:
    [row] = await db.db.query(
        "SELECT (SELECT count(*)::int FROM conversations WHERE kind = 'adult_group') AS groups,"
        " (SELECT count(*)::int FROM conversation_members) AS members,"
        " (SELECT count(*)::int FROM chat_group_requests) AS requests"
    )
    return dict(row)


async def _convo(thread_id: str) -> dict:
    [row] = await db.db.query(
        "SELECT owner_user_id AS owner, archived_at AS archived, mode, title, creator_user_id AS creator FROM conversations WHERE id = $1", [thread_id]
    )
    return dict(row)


async def test_every_adult_role_can_create_a_group(api: httpx.AsyncClient) -> None:
    player = await world.player("Pia Player")
    parent = await world.player("Pat Parent")
    kid = await world.junior(parent, "Kid Parent", 2016)
    assert kid["id"]
    coach = await world.coach("Coach Cam")
    for who in (player, parent, coach):
        friend = await world.player(f"Friend of {who['displayName']}")
        await _connect(who["userId"], friend["userId"])
        seen = await api.get("/v1/threads/groups/people", headers=await on_the_phone(who))
        assert seen.status_code == 200, seen.text[:200]
        assert [p["userId"] for p in seen.json()["people"]] == [friend["userId"]]
        made = await api.post("/v1/threads/groups", headers=await on_the_phone(who), json={"name": "Saturday crew", "userIds": [friend["userId"]]})
        assert made.status_code == 201, made.text[:200]
        assert (await _convo(made.json()["threadId"]))["owner"] == who["userId"]


async def test_new_group_people_lists_only_eligible_adults(api: httpx.AsyncClient) -> None:
    crew = await _crew(4)
    admin, people = crew["admin"], crew["people"]
    stranger = await world.player("Stranger Danger")
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [admin["userId"], people[0]["userId"]])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [people[1]["userId"], admin["userId"]])
    await db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [people[2]["userId"]])
    seen = await api.get("/v1/threads/groups/people", headers=await on_the_phone(admin))
    assert seen.status_code == 200, seen.text[:200]
    listed = [p["userId"] for p in seen.json()["people"]]
    assert listed == [people[3]["userId"]]
    assert stranger["userId"] not in listed


async def test_create_seats_admin_and_members_and_shows_in_chat(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    assert await _convo(thread_id) == {"owner": admin["userId"], "archived": None, "mode": "chat", "title": "Saturday crew", "creator": admin["userId"]}
    [rows] = await db.db.query("SELECT array_agg(user_id ORDER BY user_id) AS ids FROM conversation_members WHERE conversation_id = $1", [thread_id])
    assert sorted(rows["ids"]) == sorted([admin["userId"], *[p["userId"] for p in people]])
    for who in (admin, *people):
        listed = await api.get("/v1/threads", headers=await on_the_phone(who))
        mine = [t for t in listed.json()["items"] if t["kind"] == "adult_group"]
        assert [t["id"] for t in mine] == [thread_id]
        assert mine[0]["title"] == "Saturday crew" and mine[0]["mode"] == "chat" and mine[0]["subtitle"] is None and mine[0]["past"] is False
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[0]))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["thread"]["kind"] == "adult_group"
    assert "admin" not in seen.json()["thread"]
    owner_seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(admin))
    assert owner_seen.json()["thread"]["admin"] is True


async def test_create_refuses_bad_ids_and_writes_nothing(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    stranger = await world.player("Stranger Danger")

    made = await ensure_actor(db.db, {"id": ids.new_id("usr"), "email": "newcomer@example.com", "name": "Newcomer"})
    unconfirmed = await load_actor(db.db, made["userId"])
    assert unconfirmed is not None
    await _connect(admin["userId"], unconfirmed["userId"])
    blocked = await world.player("Blocked Bo")
    await _connect(admin["userId"], blocked["userId"])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [blocked["userId"], admin["userId"]])
    gone = await world.player("Gone Gus")
    await _connect(admin["userId"], gone["userId"])
    await db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [gone["userId"]])
    before = await _counts()
    for bad in (stranger, unconfirmed, blocked, gone, admin):
        answer = await api.post(
            "/v1/threads/groups", headers=await on_the_phone(admin), json={"name": "Saturday crew", "userIds": [people[0]["userId"], bad["userId"]]}
        )
        assert refusal(answer) == (404, "not_found", None), (bad["userId"], answer.status_code, answer.text[:200])
    assert await _counts() == before


async def test_add_members_counts_and_fails_whole_for_bad_ids(api: httpx.AsyncClient) -> None:
    crew = await _crew(4)
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [people[0]["userId"], people[1]["userId"]])
    added = await api.post(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin), json={"userIds": [people[2]["userId"], people[0]["userId"]]})
    assert added.json() == {"memberCount": 4}, added.text[:200]
    again = await api.post(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin), json={"userIds": [people[0]["userId"]]})
    assert again.json() == {"memberCount": 4}, again.text[:200]
    stranger = await world.player("Stranger Danger")
    [before] = await db.db.query("SELECT array_agg(user_id ORDER BY user_id) AS ids FROM conversation_members WHERE conversation_id = $1", [thread_id])
    denied = await api.post(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin), json={"userIds": [people[3]["userId"], stranger["userId"]]})
    assert refusal(denied) == (404, "not_found", None), denied.text[:200]
    [after] = await db.db.query("SELECT array_agg(user_id ORDER BY user_id) AS ids FROM conversation_members WHERE conversation_id = $1", [thread_id])
    assert after == before
    outsider = await api.post(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(people[0]), json={"userIds": [people[3]["userId"]]})
    assert refusal(outsider) == (403, "forbidden", "not_group_admin"), outsider.text[:200]


async def test_remove_uses_viewer_refs_and_rejects_readd_after_voluntary_leave(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    [alias_before] = await db.db.query("SELECT alias FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread_id, people[0]["userId"]])
    own = next(m["ref"] for m in await _members(api, admin, thread_id) if m["me"])
    assert refusal(await api.request("DELETE", f"/v1/threads/{thread_id}/members/{own}", headers=await on_the_phone(admin)))[0] == 404
    assert refusal(await api.request("DELETE", f"/v1/threads/{thread_id}/members/{'A' * 22}", headers=await on_the_phone(admin)))[0] == 404
    foreign = next(m["ref"] for m in await _members(api, people[1], thread_id) if not m["me"])
    assert refusal(await api.request("DELETE", f"/v1/threads/{thread_id}/members/{foreign}", headers=await on_the_phone(admin)))[0] == 404
    target = next(m["ref"] for m in await _members(api, admin, thread_id) if not m["me"])
    assert (await api.request("DELETE", f"/v1/threads/{thread_id}/members/{target}", headers=await on_the_phone(admin))).status_code == 204
    assert refusal(await api.request("DELETE", f"/v1/threads/{thread_id}/members/{target}", headers=await on_the_phone(admin)))[0] == 404
    [removed] = await db.db.query("SELECT user_id AS id FROM conversation_members WHERE conversation_id = $1 AND left_reason = 'removed'", [thread_id])
    gone = next(p for p in people if p["userId"] == removed["id"])
    assert refusal(await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(gone)))[0] == 404
    back = await api.post(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin), json={"userIds": [gone["userId"]]})
    assert back.json() == {"memberCount": 4}, back.text[:200]
    assert (await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(gone))).json()["thread"]["kind"] == "adult_group"
    [alias_after] = await db.db.query("SELECT alias FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread_id, people[0]["userId"]])
    assert alias_after["alias"] == alias_before["alias"]
    assert (await api.post(f"/v1/threads/{thread_id}/leave", headers=await on_the_phone(people[2]), json={})).status_code == 204
    refused = await api.post(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin), json={"userIds": [people[2]["userId"]]})
    assert refusal(refused) == (404, "not_found", None), refused.text[:200]


async def test_group_full_and_rate_charges(api: httpx.AsyncClient) -> None:
    admin = await world.player("Alex Bulk")
    many = []
    for i in range(99):
        person = await world.player(f"Bulk {i}")
        await _connect(admin["userId"], person["userId"])
        many.append(person)
    thread_id = await _make_group(api, admin, [p["userId"] for p in many[:98]])
    hundredth = await api.post(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin), json={"userIds": [many[98]["userId"]]})
    assert hundredth.json() == {"memberCount": 100}, hundredth.text[:200]
    extra = await world.player("Friend Extra")
    await _connect(admin["userId"], extra["userId"])
    full = await api.post(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin), json={"userIds": [extra["userId"]]})
    assert refusal(full) == (400, "bad_request", "group_full"), (full.status_code, full.text[:200])
    limits = await db.db.query("SELECT key, count FROM rate_limits WHERE key LIKE 'add-group-members:%' ORDER BY key")
    assert [(row["key"].split(":")[-1], row["count"]) for row in limits] == [("ids", 2), ("requests", 2)]


async def test_admin_leave_passes_to_longest_member_and_last_leave_archives(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    await db.db.query(
        "UPDATE conversation_members SET member_since = now() - interval '2 days' WHERE conversation_id = $1 AND user_id = $2",
        [thread_id, people[2]["userId"]],
    )
    assert (await api.post(f"/v1/threads/{thread_id}/leave", headers=await on_the_phone(people[0]), json={})).status_code == 204
    assert (await _convo(thread_id))["owner"] == admin["userId"]
    assert (await api.post(f"/v1/threads/{thread_id}/leave", headers=await on_the_phone(admin), json={})).status_code == 204
    assert (await _convo(thread_id))["owner"] == people[2]["userId"]
    assert refusal(await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(admin)))[0] == 404
    assert (await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[2]))).json()["thread"]["admin"] is True
    solo = await _make_group(api, admin, [people[1]["userId"]])
    sent = await api.post(f"/v1/threads/{solo}/messages", headers=await on_the_phone(people[1]), json={"body": "history stays"})
    assert sent.status_code == 201, sent.text[:200]
    assert (await api.post(f"/v1/threads/{solo}/leave", headers=await on_the_phone(people[1]), json={})).status_code == 204
    assert (await api.post(f"/v1/threads/{solo}/leave", headers=await on_the_phone(admin), json={})).status_code == 204
    archived = await _convo(solo)
    assert archived["owner"] is None and archived["archived"] is not None
    for who in (admin, people[1]):
        assert refusal(await api.get(f"/v1/threads/{solo}/messages", headers=await on_the_phone(who)))[0] == 404
        assert refusal(await api.post(f"/v1/threads/{solo}/messages", headers=await on_the_phone(who), json={"body": "nope"}))[0] == 404
        listed = await api.get("/v1/threads", headers=await on_the_phone(who))
        assert solo not in [t["id"] for t in listed.json()["items"]]
    listed_admin = await api.get("/v1/threads", headers=await on_the_phone(admin))
    assert [t for t in listed_admin.json()["items"] if t["kind"] == "adult_group"] == []
    [kept] = await db.db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1", [solo])
    assert kept["n"] == 1
    [rows] = await db.db.query("SELECT bool_and(left_at IS NOT NULL) AS all_left FROM conversation_members WHERE conversation_id = $1", [solo])
    assert rows["all_left"] is True


async def test_block_between_members_keeps_history_and_blocker_may_leave(api: httpx.AsyncClient) -> None:
    crew = await _crew(2)
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [people[0]["userId"], people[1]["userId"]])
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[1]), json={"body": "still here"})
    assert sent.status_code == 201, sent.text[:200]
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[0]))
    assert any(m["body"] == "still here" for m in seen.json()["messages"])
    assert (await api.post(f"/v1/threads/{thread_id}/leave", headers=await on_the_phone(people[0]), json={})).status_code == 204
    [row] = await db.db.query(
        "SELECT left_reason AS reason FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread_id, people[0]["userId"]]
    )
    assert row["reason"] == "left"


async def test_account_delete_promotes_archives_and_ends_rows(api: httpx.AsyncClient) -> None:
    crew = await _crew(2)
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [people[0]["userId"], people[1]["userId"]])
    solo = await _make_group(api, admin, [people[0]["userId"]])
    assert (await api.post(f"/v1/threads/{solo}/leave", headers=await on_the_phone(people[0]), json={})).status_code == 204
    await db.db.query(
        "UPDATE conversation_members SET member_since = now() - interval '1 day' WHERE conversation_id = $1 AND user_id = $2",
        [thread_id, people[1]["userId"]],
    )
    gone = await delete_account(api, await on_the_phone(admin))
    assert gone.status_code == 200, gone.text[:200]
    assert (await _convo(thread_id))["owner"] == people[1]["userId"]
    [rows] = await db.db.query("SELECT array_agg(user_id) AS ids FROM conversation_members WHERE conversation_id = $1", [thread_id])
    assert admin["userId"] not in (rows["ids"] or [])
    archived = await _convo(solo)
    assert archived["archived"] is not None and archived["owner"] is None
    gone2 = await delete_account(api, await on_the_phone(people[0]))
    assert gone2.status_code == 200, gone2.text[:200]
    [rest] = await db.db.query("SELECT array_agg(user_id ORDER BY user_id) AS ids FROM conversation_members WHERE conversation_id = $1", [thread_id])
    assert rest["ids"] == [people[1]["userId"]]
    assert (await _convo(thread_id))["owner"] == people[1]["userId"]


async def test_oversized_ids_are_refused_and_change_no_rows(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    before = await _counts()
    title_before = (await _convo(thread_id))["title"]
    long = "c" * 65
    headers = await on_the_phone(admin)
    assert refusal(await api.post(f"/v1/threads/{long}/members", headers=headers, json={"userIds": [people[0]["userId"]]}))[0] == 404
    assert refusal(await api.request("DELETE", f"/v1/threads/{long}/members/{'A' * 22}", headers=headers))[0] == 404
    assert refusal(await api.put(f"/v1/threads/{long}/name", headers=headers, json={"name": "Nope"}))[0] == 404
    assert await _counts() == before
    assert (await _convo(thread_id))["title"] == title_before
    assert refusal(await api.put(f"/v1/threads/{'c' * 64}/name", headers=headers, json={"name": "Fine"}))[0] == 404


async def test_members_hide_user_ids_and_follow_show_name(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    await db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [people[0]["userId"]])
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    admin_view = await _members(api, admin, thread_id)
    friend_view = await _members(api, people[1], thread_id)
    want = {"Alex Rivera": admin["userId"], "Friend 1": people[0]["userId"], "Friend 2": people[1]["userId"], "Friend 3": people[2]["userId"]}
    for payload in (admin_view, friend_view):
        for m in payload:
            assert "userId" not in m
            if m["shownAs"] == "real":
                assert m["profile"] == {"type": "account", "userId": want[m["label"]]}
            else:
                assert m["profile"] is None and m.get("tap") is None
    assert len(admin_view) == 4
    assert [m["me"] for m in admin_view if m.get("admin")] == [True]
    assert all(m["coach"] is False for m in admin_view if not m["me"])
    assert next(m for m in admin_view if m["me"])["coach"] is True
    assert all(m["shownAs"] == "real" for m in admin_view)
    friend_real = {m["label"] for m in friend_view if m["shownAs"] == "real"}
    assert friend_real == {"Alex Rivera", "Friend 1", "Friend 2"}
    hidden = [m for m in friend_view if m["shownAs"] == "alias" and not m["me"]]
    assert len(hidden) == 1
    assert hidden[0]["label"] not in ("Friend 2", "Friend 3")
    admin_refs = [m["ref"] for m in admin_view]
    friend_refs = [m["ref"] for m in friend_view]
    assert len(set(admin_refs)) == 4
    assert not set(admin_refs) & set(friend_refs)
    assert admin_refs == sorted(admin_refs)
    [row] = await db.db.query("SELECT show_name AS show FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread_id, admin["userId"]])
    assert row["show"] is False


async def test_admin_posts_read_real_and_show_name_choice_changes_nothing(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(admin), json={"body": "Welcome all"})
    assert sent.status_code == 201, sent.text[:200]
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[0]))
    message = next(m for m in seen.json()["messages"] if m["body"] == "Welcome all")
    assert message["fromCoach"] is True
    assert message["senderName"] == "Alex Rivera"
    assert message["senderShownAs"] == "real"
    await db.db.query("UPDATE conversation_members SET show_name = true WHERE conversation_id = $1 AND user_id = $2", [thread_id, admin["userId"]])
    again = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[0]))
    assert next(m for m in again.json()["messages"] if m["body"] == "Welcome all")["senderName"] == "Alex Rivera"


async def test_posting_modes_and_setmode_matrix(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[0]), json={"body": "hello from a member"})).status_code == 201
    kinds = [row["kind"] for row in await db.db.query("SELECT kind FROM notifications WHERE kind LIKE 'message.%' ORDER BY id")]
    assert kinds == ["message.new", "message.new", "message.new"]
    assert (await api.put(f"/v1/threads/{thread_id}/mode", headers=await on_the_phone(admin), json={"mode": "announcement"})).json() == {"mode": "announcement"}
    assert refusal(await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(people[0]), json={"body": "blocked now"}))[0] == 403
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(admin), json={"body": "admin announcement"})).status_code == 201
    only = {row["kind"] for row in await db.db.query("SELECT kind FROM notifications WHERE kind LIKE 'message.%'")}
    assert only == {"message.new"}
    [broadcasts] = await db.db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'message.broadcast'")
    assert broadcasts["n"] == 0
    assert refusal(await api.put(f"/v1/threads/{thread_id}/mode", headers=await on_the_phone(people[0]), json={"mode": "chat"}))[0] == 403
    outsider = await world.coach("Coach Kim")
    assert refusal(await api.put(f"/v1/threads/{thread_id}/mode", headers=await on_the_phone(outsider), json={"mode": "chat"}))[0] == 404


async def test_coach_group_setmode_and_details_refusal_for_adult_groups(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    assert refusal(await api.get(f"/v1/threads/{thread_id}/details", headers=await on_the_phone(people[0])))[0] == 404
    coach = await world.coach("Coach Kim")
    offering = await world.lesson(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]])
    parent = await world.player("Parent Pat")
    await world.booked(parent, session["id"])
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"offeringId": offering["offering"]["id"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    group_id = opened.json()["threadId"]
    assert (await api.put(f"/v1/threads/{group_id}/mode", headers=await on_the_phone(coach), json={"mode": "announcement"})).json() == {"mode": "announcement"}
    assert refusal(await api.put(f"/v1/threads/{group_id}/mode", headers=await on_the_phone(parent), json={"mode": "chat"}))[0] == 403
    other = await world.coach("Coach Lee")
    assert refusal(await api.put(f"/v1/threads/{group_id}/mode", headers=await on_the_phone(other), json={"mode": "chat"}))[0] == 404
    [row] = await db.db.query("SELECT mode FROM conversations WHERE id = $1", [group_id])
    assert row["mode"] == "announcement"


async def test_mentions_by_member_ref(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    picker = await api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin), params={"mentionPicker": True})
    assert picker.status_code == 200, picker.text[:200]
    assert len(picker.json()["members"]) == 3
    first = picker.json()["members"][0]
    assert first["mention"]
    sent = await api.post(
        f"/v1/threads/{thread_id}/messages",
        headers=await on_the_phone(admin),
        json={"body": "hi @member", "mentions": [first["mention"]], "mentionSpans": [{"ref": first["mention"], "start": 3, "end": 10}]},
    )
    assert sent.status_code == 201, sent.text[:200]
