from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

CAST = "/v1/coach/broadcasts"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _series(coach: dict, **changes: object) -> dict:
    wish = {"kind": "group", "capacity": 8, "priceCents": 0, "startTime": "18:00"}
    wish.update(changes)
    return await world.lesson(coach, **wish)


async def _book(api: httpx.AsyncClient, mine: dict[str, str], session_id: str, player_id: str | None = None) -> str:
    made = await api.post(
        "/v1/bookings",
        headers=_new(mine),
        json={"sessionId": session_id, **({"playerIds": [player_id]} if player_id else {}), "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]["id"]


async def _follow_both(first: dict, second: dict) -> None:
    from app.domains.connections.service.follows import follow

    await follow(db.db, first, second["userId"], "tap")
    await follow(db.db, second, first["userId"], "tap")


async def _cast_setup(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Cast")
    dave = await world.player("Dave Cast")
    made = await _series(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [made["offering"]["id"]])
    await _book(api, await on_the_phone(maya), session["id"])
    await _book(api, await on_the_phone(dave), session["id"])
    await _follow_both(coach, maya)
    await _follow_both(coach, dave)
    return {"coach": coach, "maya": maya, "dave": dave}


async def test_audience_lists_taught_accounts(api: httpx.AsyncClient) -> None:
    part = await _cast_setup(api)
    coach, maya = part["coach"], part["maya"]
    parent = await world.player("Pat Cast")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    junior = await world.junior(parent, "Kid Cast", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await world.lesson(coach, kind="group", capacity=8, priceCents=0, startTime="10:00", audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [made["offering"]["id"]])
    await _book(api, await on_the_phone(parent), session["id"], junior["id"])
    stale = await world.player("Stale Student")
    await _book(api, await on_the_phone(stale), session["id"])
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1", [stale["userId"]])
    stranger = await world.player("Stranger Danger")
    seen = await api.get(f"{CAST}/audience", headers=await on_the_phone(coach))
    assert seen.status_code == 200, seen.text[:300]
    body = seen.json()
    by_id = {r["userId"]: r for r in body["recipients"]}
    assert stranger["userId"] not in by_id
    assert by_id[maya["userId"]]["active"] is True
    assert by_id[maya["userId"]]["children"] == []
    assert by_id[maya["userId"]]["connected"] is True
    assert by_id[parent["userId"]]["active"] is True
    assert by_id[parent["userId"]]["children"] == [{"playerId": junior["id"], "name": "Kid Cast"}]
    assert by_id[parent["userId"]]["connected"] is True
    assert by_id[stale["userId"]]["active"] is False
    assert by_id[stale["userId"]]["connected"] is True
    assert body["total"] == sum(1 for r in body["recipients"] if r["active"])
    assert (await api.get(f"{CAST}/audience", headers=await on_the_phone(maya))).status_code == 403


async def test_private_send_list_and_detail(api: httpx.AsyncClient) -> None:
    part = await _cast_setup(api)
    coach, maya, dave = part["coach"], part["maya"], part["dave"]
    coach_phone = await on_the_phone(coach)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Rain plan", "mode": "private"})
    assert made.status_code == 201, made.text[:300]
    body = made.json()
    assert (body["mode"], body["threadId"], body["sent"], body["failed"], body["gone"]) == ("private", None, 2, [], [])
    broadcast_id = body["broadcastId"]
    for person in (maya, dave):
        thread = await db.db.query(
            "SELECT id FROM conversations WHERE kind = 'direct' AND provider_id = $1 AND direct_user_id = $2",
            [coach["providerId"], person["userId"]],
        )
        assert thread
        mine = (await api.get(f"/v1/threads/{thread[0]['id']}/messages", headers=await on_the_phone(person))).json()["messages"]
        assert [m["body"] for m in mine if m["kind"] == "text"] == ["Rain plan"]
    listed = (await api.get(f"{CAST}", headers=coach_phone)).json()
    assert [(i["id"], i["sent"], i["failed"], i["gone"], i["deleted"]) for i in listed["items"]] == [(broadcast_id, 2, 0, 0, False)]
    assert listed["nextCursor"] is None
    detail = (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()
    assert (detail["body"], detail["mode"], detail["deleted"]) == ("Rain plan", "private", False)
    assert {(d["state"], d["current"]) for d in detail["deliveries"]} == {("sent", True)}
    assert (await api.get(f"{CAST}/{broadcast_id}", headers=await on_the_phone(maya))).status_code == 403
    other = await world.coach("Other Coach")
    assert (await api.get(f"{CAST}/{broadcast_id}", headers=await on_the_phone(other))).status_code == 404
    assert (await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "  ", "mode": "private"})).status_code == 422


async def test_private_excludes_and_singles(api: httpx.AsyncClient) -> None:
    part = await _cast_setup(api)
    coach, maya, dave = part["coach"], part["maya"], part["dave"]
    coach_phone = await on_the_phone(coach)
    left_out = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Tip A", "mode": "private", "excludedUserIds": [dave["userId"]]})
    assert left_out.status_code == 201, left_out.text[:300]
    detail = (await api.get(f"{CAST}/{left_out.json()['broadcastId']}", headers=coach_phone)).json()
    assert [d["userId"] for d in detail["deliveries"]] == [maya["userId"]]
    solo = await api.post(
        f"{CAST}",
        headers=_new(coach_phone),
        json={"body": "Solo", "mode": "group", "name": "Unused", "excludedUserIds": [maya["userId"]]},
    )
    assert solo.status_code == 201, solo.text[:300]
    assert (solo.json()["mode"], solo.json()["threadId"], solo.json()["sent"]) == ("private", None, 1)
    empty = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "None", "mode": "private", "excludedUserIds": [maya["userId"], dave["userId"]]})
    assert (empty.status_code, empty.json()["error"]["details"]["reason"]) == (422, "no_recipients")


async def test_group_mode(api: httpx.AsyncClient) -> None:
    part = await _cast_setup(api)
    coach, dave = part["coach"], part["dave"]
    coach_phone = await on_the_phone(coach)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Huddle", "mode": "group", "name": "Roster"})
    assert made.status_code == 201, made.text[:300]
    body = made.json()
    assert (body["mode"], body["sent"], body["failed"], body["gone"]) == ("group", 2, [], [])
    assert body["threadId"]
    group = (await api.get(f"/v1/threads/{body['threadId']}/messages", headers=await on_the_phone(dave))).json()["messages"]
    assert [m["body"] for m in group if m["kind"] == "text"] == ["Huddle"]
    listed = (await api.get(f"{CAST}", headers=coach_phone)).json()
    assert [i["threadId"] for i in listed["items"] if i["id"] == body["broadcastId"]] == [body["threadId"]]
    outsider = await world.player("Outsider Ollie")
    made2 = await _series(coach, startTime="10:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [made2["offering"]["id"]])
    await _book(api, await on_the_phone(outsider), session["id"])
    from app.domains.connections.service.follows import unfollow

    await unfollow(db.db, outsider, coach["userId"])
    refused = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Nope", "mode": "group", "name": "Roster"})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (422, "broadcast_group_unconnected")
    assert outsider["userId"] in refused.json()["error"]["details"]["userIds"]
    assert (await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Nope", "mode": "group"})).status_code == 422


async def test_patch_holds_back_blocked(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import direct_thread

    part = await _cast_setup(api)
    coach, maya, dave = part["coach"], part["maya"], part["dave"]
    assert coach["providerId"] is not None
    coach_phone, maya_phone = await on_the_phone(coach), await on_the_phone(maya)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Rain plan", "mode": "private"})
    broadcast_id = made.json()["broadcastId"]
    direct = await direct_thread(db.db, coach["providerId"], maya["userId"])
    assert (await api.put(f"/v1/threads/{direct}/block", headers=maya_phone)).status_code == 204
    changed = await api.patch(f"{CAST}/{broadcast_id}", headers=coach_phone, json={"body": "Dry plan"})
    assert changed.status_code == 200, changed.text[:300]
    assert (changed.json()["changed"], changed.json()["total"]) == (1, 2)
    detail = (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()
    assert detail["body"] == "Dry plan"
    by_id = {d["userId"]: d for d in detail["deliveries"]}
    assert (by_id[maya["userId"]]["current"], by_id[dave["userId"]]["current"]) == (False, True)
    mine = (await api.get(f"/v1/threads/{direct}/messages", headers=maya_phone)).json()["messages"]
    assert [m["body"] for m in mine if m["kind"] == "text"] == ["Rain plan"]
    assert (await api.delete(f"/v1/threads/{direct}/block", headers=maya_phone)).status_code == 204
    await _follow_both(coach, maya)
    again = await api.patch(f"{CAST}/{broadcast_id}", headers=coach_phone, json={"body": "Dry plan"})
    assert again.status_code == 200, again.text[:300]
    assert (again.json()["changed"], again.json()["total"]) == (1, 2)
    assert [d["name"] for d in again.json()["deliveries"] if d["updated"]] == ["Maya Cast"]


async def test_delete_and_retry(api: httpx.AsyncClient) -> None:
    part = await _cast_setup(api)
    coach = part["coach"]
    coach_phone = await on_the_phone(coach)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Tip B", "mode": "private"})
    broadcast_id = made.json()["broadcastId"]
    gone = await api.delete(f"{CAST}/{broadcast_id}", headers=coach_phone)
    assert gone.status_code == 200, gone.text[:300]
    assert (gone.json()["changed"], gone.json()["total"]) == (2, 2)
    detail = (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()
    assert detail["deleted"] is True
    assert (await api.patch(f"{CAST}/{broadcast_id}", headers=coach_phone, json={"body": "Late"})).status_code == 409
    assert (await api.post(f"{CAST}/{broadcast_id}/retry", headers=_new(coach_phone))).status_code == 409
    twice = await api.delete(f"{CAST}/{broadcast_id}", headers=coach_phone)
    assert (twice.status_code, twice.json()["changed"]) == (200, 0)


async def test_retry_noop_and_delete_nowhere(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import direct_thread

    part = await _cast_setup(api)
    coach, maya, dave = part["coach"], part["maya"], part["dave"]
    assert coach["providerId"] is not None
    coach_phone = await on_the_phone(coach)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Heads up", "mode": "private"})
    assert made.status_code == 201, made.text[:300]
    broadcast_id = made.json()["broadcastId"]
    noop = await api.post(f"{CAST}/{broadcast_id}/retry", headers=_new(coach_phone))
    assert (noop.json()["sent"], noop.json()["failed"], noop.json()["gone"]) == (0, [], [])
    for person in (maya, dave):
        direct = await direct_thread(db.db, coach["providerId"], person["userId"])
        assert (await api.put(f"/v1/threads/{direct}/block", headers=await on_the_phone(person))).status_code == 204
    nowhere = await api.delete(f"{CAST}/{broadcast_id}", headers=coach_phone)
    assert (nowhere.status_code, nowhere.json()["error"]["details"]["reason"]) == (409, "broadcast_nowhere")
    assert (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()["deleted"] is False
    for person in (maya, dave):
        direct = await direct_thread(db.db, coach["providerId"], person["userId"])
        assert (await api.delete(f"/v1/threads/{direct}/block", headers=await on_the_phone(person))).status_code == 204
        await _follow_both(coach, person)
    cleared = await api.delete(f"{CAST}/{broadcast_id}", headers=coach_phone)
    assert (cleared.status_code, cleared.json()["changed"]) == (200, 2)


async def test_lookup_and_group_sync(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import broadcasts

    part = await _cast_setup(api)
    coach = part["coach"]
    coach_phone = await on_the_phone(coach)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Huddle", "mode": "group", "name": "Roster"})
    broadcast_id, thread_id = made.json()["broadcastId"], made.json()["threadId"]
    [row] = await db.db.query("SELECT id FROM messages WHERE conversation_id = $1 AND kind = 'text'", [thread_id])
    found = await broadcasts.broadcast_for_message(db.db, thread_id, row["id"])
    assert found == {"broadcastId": broadcast_id, "mode": "group", "deleted": False, "current": True}
    assert await broadcasts.broadcast_for_message(db.db, thread_id, "msg_nothing") is None
    assert await broadcasts.sync_group_broadcast_from_message(db.db, thread_id, row["id"], "Huddle v2") == {"broadcastId": broadcast_id}
    assert (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()["body"] == "Huddle v2"
    assert await broadcasts.sync_group_broadcast_from_message(db.db, thread_id, row["id"], None) == {"broadcastId": broadcast_id}
    assert (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()["deleted"] is True


async def test_gone_precheck_at_send(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import broadcasts
    from app.domains.chat.service.threads import direct_thread

    part = await _cast_setup(api)
    coach, dave = part["coach"], part["dave"]
    assert coach["providerId"] is not None
    coach_phone = await on_the_phone(coach)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Ping", "mode": "private"})
    broadcast_id = made.json()["broadcastId"]
    direct = await direct_thread(db.db, coach["providerId"], dave["userId"])
    assert (await api.put(f"/v1/threads/{direct}/block", headers=await on_the_phone(dave))).status_code == 204
    seen = await api.get(f"{CAST}/audience", headers=coach_phone)
    assert dave["userId"] not in [r["userId"] for r in seen.json()["recipients"]]
    assert await broadcasts._deliver_private(db.db, coach, coach["providerId"], broadcast_id, "Ping", dave["userId"]) == (
        dave["userId"],
        None,
        "gone",
    )
    detail = (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()
    by_id = {d["userId"]: d for d in detail["deliveries"]}
    assert (by_id[dave["userId"]]["state"], by_id[dave["userId"]]["current"]) == ("gone", False)


async def test_coach_student_gets_pair_copy(api: httpx.AsyncClient) -> None:
    part = await _cast_setup(api)
    coach = part["coach"]
    coach_phone = await on_the_phone(coach)
    pupil = await world.coach("Pupil Coach")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [pupil["userId"]])
    made = await _series(coach, startTime="10:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [made["offering"]["id"]])
    await _book(api, await on_the_phone(pupil), session["id"])
    await _follow_both(coach, pupil)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Ping", "mode": "private"})
    assert made.status_code == 201, made.text[:300]
    detail = (await api.get(f"{CAST}/{made.json()['broadcastId']}", headers=coach_phone)).json()
    thread_id = next(d["threadId"] for d in detail["deliveries"] if d["userId"] == pupil["userId"])
    [row] = await db.db.query("SELECT kind FROM conversations WHERE id = $1", [thread_id])
    assert row["kind"] == "pair"
    assert await db.db.query("SELECT id FROM conversations WHERE kind = 'direct' AND direct_user_id = $1", [pupil["userId"]]) == []
    mine = (await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(pupil))).json()["messages"]
    assert [m["body"] for m in mine if m["kind"] == "text"] == ["Ping"]


async def test_coach_block_holds_back_same(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import direct_thread

    part = await _cast_setup(api)
    coach, maya, dave = part["coach"], part["maya"], part["dave"]
    assert coach["providerId"] is not None
    coach_phone = await on_the_phone(coach)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Rain plan", "mode": "private"})
    broadcast_id = made.json()["broadcastId"]
    direct = await direct_thread(db.db, coach["providerId"], maya["userId"])
    assert (await api.put(f"/v1/threads/{direct}/block", headers=coach_phone)).status_code == 204
    held = await api.patch(f"{CAST}/{broadcast_id}", headers=coach_phone, json={"body": "Dry plan"})
    assert (held.json()["changed"], held.json()["total"]) == (1, 2)
    detail = (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()
    by_id = {d["userId"]: d for d in detail["deliveries"]}
    assert (by_id[maya["userId"]]["current"], by_id[dave["userId"]]["current"]) == (False, True)
    assert (await api.delete(f"/v1/threads/{direct}/block", headers=coach_phone)).status_code == 204
    await _follow_both(coach, maya)
    again = await api.patch(f"{CAST}/{broadcast_id}", headers=coach_phone, json={"body": "Dry plan"})
    assert (again.json()["changed"], again.json()["total"]) == (1, 2)


async def test_audience_skips_deleted_and_counts_camp(api: httpx.AsyncClient) -> None:
    part = await _cast_setup(api)
    coach, dave = part["coach"], part["dave"]
    coach_phone = await on_the_phone(coach)
    await db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [dave["userId"]])
    sam = await world.player("Sam Camper")
    made = await world.camp(coach)
    [option] = await db.db.query("SELECT id FROM event_options WHERE event_id = $1", [made["event"]["id"]])
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [sam["userId"]])
    signed = await api.post(
        f"/v1/events/{made['event']['id']}/registrations",
        headers=_new(await on_the_phone(sam)),
        json={"optionId": option["id"], "playerId": player["id"], "photoConsent": True},
    )
    assert signed.status_code == 201, signed.text[:300]
    seen = await api.get(f"{CAST}/audience", headers=coach_phone)
    assert seen.status_code == 200, seen.text[:300]
    by_id = {r["userId"]: r for r in seen.json()["recipients"]}
    assert dave["userId"] not in by_id
    assert by_id[sam["userId"]]["active"] is True


async def test_private_partial_failure_names_and_retries(api: httpx.AsyncClient, monkeypatch) -> None:
    from app.domains.chat.service import broadcasts as broadcasts_svc

    coach = await world.coach()
    users = [await world.player(f"Cast All {i}") for i in range(21)]
    made = await _series(coach, capacity=30)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [made["offering"]["id"]])
    for person in users:
        await _book(api, await on_the_phone(person), session["id"])
        await _follow_both(coach, person)
    doomed = users[7]
    real_send = broadcasts_svc.send_message
    attempts: list[str] = []

    async def flaky(database, actor, thread_id, body):
        members = await database.query("SELECT user_id FROM conversation_members WHERE conversation_id = $1", [thread_id])
        if doomed["userId"] in {m["user_id"] for m in members} and not attempts:
            attempts.append(thread_id)
            raise RuntimeError("refused row")
        return await real_send(database, actor, thread_id, body)

    monkeypatch.setattr(broadcasts_svc, "send_message", flaky)
    coach_phone = await on_the_phone(coach)
    cast = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Rain plan", "mode": "private"})
    assert cast.status_code == 201, cast.text[:300]
    body = cast.json()
    assert body["sent"] == 20
    assert body["failed"] == [{"userId": doomed["userId"], "name": "Cast All 7"}]
    again = await api.post(f"{CAST}/{body['broadcastId']}/retry", headers=_new(coach_phone))
    assert again.status_code == 200, again.text[:300]
    assert (again.json()["sent"], again.json()["failed"]) == (1, [])
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE kind = 'direct' AND provider_id = $1 AND direct_user_id = $2",
        [coach["providerId"], doomed["userId"]],
    )
    mine = (await api.get(f"/v1/threads/{thread['id']}/messages", headers=await on_the_phone(doomed))).json()["messages"]
    assert [m["body"] for m in mine if m["kind"] == "text"] == ["Rain plan"]


async def _late_of(api: httpx.AsyncClient, coach_phone: dict[str, str], broadcast_id: str) -> int:
    listed = (await api.get(f"{CAST}", headers=coach_phone)).json()
    [item] = [i for i in listed["items"] if i["id"] == broadcast_id]
    return item["late"]


async def _cast_current(api: httpx.AsyncClient, phone: dict[str, str], thread_id: str) -> list[bool | None]:
    mine = (await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)).json()["messages"]
    return [(m["broadcast"]["current"] if m["broadcast"] else None) for m in mine if m["kind"] == "text"]


async def test_edit_marks_late_until_caught_up(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import direct_thread

    part = await _cast_setup(api)
    coach, maya, dave = part["coach"], part["maya"], part["dave"]
    coach_phone, maya_phone = await on_the_phone(coach), await on_the_phone(maya)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Rain plan", "mode": "private"})
    broadcast_id = made.json()["broadcastId"]
    assert await _late_of(api, coach_phone, broadcast_id) == 0
    maya_direct = await direct_thread(db.db, coach["providerId"], maya["userId"])
    dave_direct = await direct_thread(db.db, coach["providerId"], dave["userId"])
    assert (await api.put(f"/v1/threads/{maya_direct}/block", headers=maya_phone)).status_code == 204
    changed = await api.patch(f"{CAST}/{broadcast_id}", headers=coach_phone, json={"body": "Dry plan"})
    assert (changed.json()["changed"], changed.json()["total"]) == (1, 2)
    assert await _late_of(api, coach_phone, broadcast_id) == 1
    assert await _cast_current(api, coach_phone, maya_direct) == [False]
    assert await _cast_current(api, coach_phone, dave_direct) == [True]
    assert await _cast_current(api, maya_phone, maya_direct) == [None]
    assert (await api.delete(f"/v1/threads/{maya_direct}/block", headers=maya_phone)).status_code == 204
    await _follow_both(coach, maya)
    again = await api.patch(f"{CAST}/{broadcast_id}", headers=coach_phone, json={"body": "Dry plan"})
    assert again.status_code == 200, again.text[:300]
    assert await _late_of(api, coach_phone, broadcast_id) == 0
    assert await _cast_current(api, coach_phone, maya_direct) == [True]


async def test_delete_marks_late_until_caught_up(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import direct_thread

    part = await _cast_setup(api)
    coach, maya, dave = part["coach"], part["maya"], part["dave"]
    coach_phone, maya_phone = await on_the_phone(coach), await on_the_phone(maya)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Rain plan", "mode": "private"})
    broadcast_id = made.json()["broadcastId"]
    maya_direct = await direct_thread(db.db, coach["providerId"], maya["userId"])
    dave_direct = await direct_thread(db.db, coach["providerId"], dave["userId"])
    assert (await api.put(f"/v1/threads/{maya_direct}/block", headers=maya_phone)).status_code == 204
    gone = await api.delete(f"{CAST}/{broadcast_id}", headers=coach_phone)
    assert (gone.json()["changed"], gone.json()["total"]) == (1, 2)
    assert await _late_of(api, coach_phone, broadcast_id) == 1
    assert await _cast_current(api, coach_phone, maya_direct) == [False]
    assert await _cast_current(api, coach_phone, dave_direct) == [True]
    assert (await api.delete(f"/v1/threads/{maya_direct}/block", headers=maya_phone)).status_code == 204
    await _follow_both(coach, maya)
    again = await api.delete(f"{CAST}/{broadcast_id}", headers=coach_phone)
    assert again.status_code == 200, again.text[:300]
    assert await _late_of(api, coach_phone, broadcast_id) == 0
    assert await _cast_current(api, coach_phone, maya_direct) == [True]


async def test_group_broadcast_stays_current(api: httpx.AsyncClient) -> None:
    part = await _cast_setup(api)
    coach = part["coach"]
    coach_phone = await on_the_phone(coach)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Huddle", "mode": "group", "name": "Roster"})
    broadcast_id = made.json()["broadcastId"]
    thread_id = made.json()["threadId"]
    changed = await api.patch(f"{CAST}/{broadcast_id}", headers=coach_phone, json={"body": "Huddle at 5"})
    assert changed.status_code == 200, changed.text[:300]
    assert await _late_of(api, coach_phone, broadcast_id) == 0
    assert await _cast_current(api, coach_phone, thread_id) == [True]


async def test_detail_marks_unwritable_delivery_unreachable(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import direct_thread

    part = await _cast_setup(api)
    coach, maya, dave = part["coach"], part["maya"], part["dave"]
    coach_phone, maya_phone = await on_the_phone(coach), await on_the_phone(maya)
    made = await api.post(f"{CAST}", headers=_new(coach_phone), json={"body": "Rain plan", "mode": "private"})
    broadcast_id = made.json()["broadcastId"]
    direct = await direct_thread(db.db, coach["providerId"], maya["userId"])
    assert (await api.put(f"/v1/threads/{direct}/block", headers=maya_phone)).status_code == 204
    detail = (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()
    by_id = {d["userId"]: d for d in detail["deliveries"]}
    assert (by_id[maya["userId"]]["reachable"], by_id[dave["userId"]]["reachable"]) == (False, True)
    assert (await api.delete(f"/v1/threads/{direct}/block", headers=maya_phone)).status_code == 204
    await _follow_both(coach, maya)
    detail = (await api.get(f"{CAST}/{broadcast_id}", headers=coach_phone)).json()
    by_id = {d["userId"]: d for d in detail["deliveries"]}
    assert (by_id[maya["userId"]]["reachable"], by_id[dave["userId"]]["reachable"]) == (True, True)
