import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed
from tests.stories.test_group_reports import _coach_msg, _direct_pair, _view


async def _offering_world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]])
    await world.booked(maya, session["id"])
    opened = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"sessionId": session["id"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    return {"coach": coach, "maya": maya, "thread_id": opened.json()["threadId"]}


async def _adult_world(api: httpx.AsyncClient) -> dict:

    admin = await world.player("Alex Rivera")
    friends = [await world.player(f"Group Friend {i}") for i in (1, 2)]
    for person in friends:
        low, high = sorted([admin["userId"], person["userId"]])
        await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    made = await api.post(
        "/v1/threads/groups", headers=keyed(await on_the_phone(admin)), json={"name": "Saturday crew", "userIds": [p["userId"] for p in friends]}
    )
    assert made.status_code == 201, made.text[:200]
    return {"admin": admin, "friends": friends, "thread_id": made.json()["threadId"]}


async def _event_world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    camp = await world.camp(coach)
    await world.registered(maya, camp)
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"eventId": camp["event"]["id"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    return {"coach": coach, "maya": maya, "thread_id": opened.json()["threadId"]}


async def _group_post(api: httpx.AsyncClient, viewer: dict, thread_id: str, reason: str = "spam"):

    return await api.post(f"/v1/threads/{thread_id}/group-report", headers=keyed(await on_the_phone(viewer)), json={"reason": reason})


async def _group_row(thread_id: str, reporter_id: str) -> dict | None:
    rows = await db.db.query(
        "SELECT reason, reported_user_id AS reported, target_type AS target FROM message_reports"
        " WHERE conversation_id = $1 AND reporter_user_id = $2 AND target_type = 'group_conversation'",
        [thread_id, reporter_id],
    )
    return dict(rows[0]) if rows else None


async def test_group_report_saves_across_thread_kinds(api: httpx.AsyncClient) -> None:
    offering, adult, event = await _offering_world(api), await _adult_world(api), await _event_world(api)
    assert (await _group_post(api, offering["maya"], offering["thread_id"])).status_code == 204
    assert (await _group_post(api, adult["friends"][0], adult["thread_id"], "harassment")).status_code == 204
    assert (await _group_post(api, event["maya"], event["thread_id"], "other")).status_code == 204
    assert await _group_row(offering["thread_id"], offering["maya"]["userId"]) == {"reason": "spam", "reported": None, "target": "group_conversation"}
    assert (await _group_row(adult["thread_id"], adult["friends"][0]["userId"]))["reason"] == "harassment"
    assert (await _group_row(event["thread_id"], event["maya"]["userId"]))["reason"] == "other"


async def test_group_report_writes_only_the_row(api: httpx.AsyncClient) -> None:
    w = await _offering_world(api)
    tables = ["user_blocks", "provider_blocks", "conversation_members", "messages", "notifications", "bookings", "message_reports"]
    before = {t: (await db.db.query(f"SELECT count(*)::int AS n FROM {t}"))[0]["n"] for t in tables}
    assert (await _group_post(api, w["maya"], w["thread_id"])).status_code == 204
    after = {t: (await db.db.query(f"SELECT count(*)::int AS n FROM {t}"))[0]["n"] for t in tables}
    assert after == {**before, "message_reports": before["message_reports"] + 1}


async def test_group_report_keeps_first_reason(api: httpx.AsyncClient) -> None:
    w = await _offering_world(api)
    assert (await _group_post(api, w["maya"], w["thread_id"])).status_code == 204
    assert (await _group_post(api, w["maya"], w["thread_id"], "harassment")).status_code == 204
    assert (await _group_row(w["thread_id"], w["maya"]["userId"]))["reason"] == "spam"


async def test_group_report_refuses_admins(api: httpx.AsyncClient) -> None:
    offering, adult, event = await _offering_world(api), await _adult_world(api), await _event_world(api)
    assert refusal(await _group_post(api, offering["coach"], offering["thread_id"])) == (403, "forbidden", "group_admin")
    assert refusal(await _group_post(api, adult["admin"], adult["thread_id"])) == (403, "forbidden", "group_admin")
    assert refusal(await _group_post(api, event["coach"], event["thread_id"])) == (403, "forbidden", "group_admin")
    assert await _group_row(offering["thread_id"], offering["coach"]["userId"]) is None


async def test_group_report_refuses_direct_threads(api: httpx.AsyncClient) -> None:
    pair = await _direct_pair(api)
    assert refusal(await _group_post(api, pair["parent"], pair["thread_id"])) == (400, "bad_request", "not_group")


async def test_group_report_refuses_outsiders_left_and_unknown(api: httpx.AsyncClient) -> None:

    w = await _offering_world(api)
    stranger = await world.player("Stranger Danger")
    assert refusal(await _group_post(api, stranger, w["thread_id"]))[0] == 404
    grown = await _adult_world(api)
    assert (await api.post(f"/v1/threads/{grown['thread_id']}/leave", headers=keyed(await on_the_phone(grown["friends"][0])), json={})).status_code == 204
    assert refusal(await _group_post(api, grown["friends"][0], grown["thread_id"]))[0] == 404
    assert refusal(await _group_post(api, w["maya"], "cnv_missing"))[0] == 404


async def test_group_report_refuses_member_without_stored_row(api: httpx.AsyncClient) -> None:
    w = await _offering_world(api)
    rowless = await world.player("Rowless Robin")
    await db.db.query("INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [w["thread_id"], rowless["userId"]])
    assert refusal(await _group_post(api, rowless, w["thread_id"]))[0] == 404
    assert await _group_row(w["thread_id"], rowless["userId"]) is None


async def test_group_report_stays_eligible_after_provider_block(api: httpx.AsyncClient) -> None:
    w = await _offering_world(api)
    await db.db.query(
        "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [w["coach"]["providerId"], w["maya"]["userId"]]
    )
    assert (await _group_post(api, w["maya"], w["thread_id"])).status_code == 204
    [row] = await db.db.query(
        "SELECT left_at IS NULL AS active FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [w["thread_id"], w["maya"]["userId"]]
    )
    assert row["active"] is True
    assert await _group_row(w["thread_id"], w["maya"]["userId"]) is not None


async def test_group_report_eligibility_beats_duplicate(api: httpx.AsyncClient) -> None:

    grown = await _adult_world(api)
    friend = grown["friends"][0]
    assert (await _group_post(api, friend, grown["thread_id"])).status_code == 204
    assert (await api.post(f"/v1/threads/{grown['thread_id']}/leave", headers=keyed(await on_the_phone(friend)), json={})).status_code == 204
    assert refusal(await _group_post(api, friend, grown["thread_id"]))[0] == 404
    [count] = await db.db.query(
        "SELECT count(*)::int AS n FROM message_reports WHERE conversation_id = $1 AND reporter_user_id = $2 AND target_type = 'group_conversation'",
        [grown["thread_id"], friend["userId"]],
    )
    assert count["n"] == 1


async def test_group_report_validation(api: httpx.AsyncClient) -> None:

    w = await _offering_world(api)
    mine = keyed(await on_the_phone(w["maya"]))
    assert (await api.post(f"/v1/threads/{w['thread_id']}/group-report", headers=mine, json={"reason": "Pushy"})).status_code == 422
    assert (await api.post(f"/v1/threads/{w['thread_id']}/group-report", headers=mine, json={})).status_code == 422
    assert (await api.post(f"/v1/threads/{w['thread_id']}/group-report", headers=mine, json={"reason": "spam", "note": "x"})).status_code == 422
    assert (await api.post(f"/v1/threads/{'t' * 65}/group-report", headers=mine, json={"reason": "spam"})).status_code == 404
    assert await _group_row(w["thread_id"], w["maya"]["userId"]) is None


async def test_group_report_duplicate_only_while_eligible(api: httpx.AsyncClient) -> None:

    grown = await _adult_world(api)
    friend = grown["friends"][0]
    assert (await _group_post(api, friend, grown["thread_id"])).status_code == 204
    assert (await _group_post(api, friend, grown["thread_id"], "harassment")).status_code == 204
    [count] = await db.db.query(
        "SELECT count(*)::int AS n FROM message_reports WHERE conversation_id = $1 AND reporter_user_id = $2 AND target_type = 'group_conversation'",
        [grown["thread_id"], friend["userId"]],
    )
    assert count["n"] == 1
    assert (await api.post(f"/v1/threads/{grown['thread_id']}/leave", headers=keyed(await on_the_phone(friend)), json={})).status_code == 204
    assert refusal(await _group_post(api, friend, grown["thread_id"])) == (404, "not_found", None)


async def test_can_report_group_flags(api: httpx.AsyncClient) -> None:
    offering, adult = await _offering_world(api), await _adult_world(api)
    pair = await _direct_pair(api)
    assert (await _view(api, offering["maya"], offering["thread_id"]))["canReportGroup"] is True
    assert (await _view(api, offering["coach"], offering["thread_id"]))["canReportGroup"] is False
    assert (await _view(api, pair["parent"], pair["thread_id"]))["canReportGroup"] is False
    members = await api.get(f"/v1/threads/{adult['thread_id']}/members", headers=await on_the_phone(adult["friends"][0]))
    assert members.json()["canReportGroup"] is True
    members = await api.get(f"/v1/threads/{adult['thread_id']}/members", headers=await on_the_phone(adult["admin"]))
    assert members.json()["canReportGroup"] is False


async def test_can_report_group_absent_on_roster_and_picker(api: httpx.AsyncClient) -> None:
    grown = await _adult_world(api)
    members = await api.get(f"/v1/threads/{grown['thread_id']}/members", headers=await on_the_phone(grown["friends"][0]))
    assert all("canReportGroup" not in entry for entry in members.json()["members"])
    picked = await api.get(f"/v1/threads/{grown['thread_id']}/members?mentionPicker=true", headers=await on_the_phone(grown["friends"][0]))
    assert picked.status_code == 200, picked.text[:200]
    assert picked.json()["members"]
    assert all("canReportGroup" not in entry for entry in picked.json()["members"])


async def test_can_report_group_independent_of_can_leave(api: httpx.AsyncClient) -> None:
    w = await _offering_world(api)
    members = await api.get(f"/v1/threads/{w['thread_id']}/members", headers=await on_the_phone(w["maya"]))
    assert members.json()["canLeave"] is False
    assert members.json()["canReportGroup"] is True
    members = await api.get(f"/v1/threads/{w['thread_id']}/members", headers=await on_the_phone(w["coach"]))
    assert members.json()["canLeave"] is False
    assert members.json()["canReportGroup"] is False


async def test_group_report_matches_read_sync_state(api: httpx.AsyncClient) -> None:
    w = await _offering_world(api)
    assert (await _view(api, w["maya"], w["thread_id"]))["canReportGroup"] is True
    assert (await _group_post(api, w["maya"], w["thread_id"])).status_code == 204
    await db.db.query(
        "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [w["coach"]["providerId"], w["maya"]["userId"]]
    )
    assert (await api.get(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(w["maya"]))).status_code == 200
    assert (await _view(api, w["maya"], w["thread_id"]))["canReportGroup"] is True
    assert (await _group_post(api, w["maya"], w["thread_id"], "harassment")).status_code == 204


async def test_group_report_keeps_working_through_block_and_unblock(api: httpx.AsyncClient) -> None:
    w = await _offering_world(api)
    await db.db.query(
        "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [w["coach"]["providerId"], w["maya"]["userId"]]
    )
    assert (await api.get(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(w["coach"]))).status_code == 200
    [row] = await db.db.query(
        "SELECT left_at IS NULL AS active, left_by_sync AS sync FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
        [w["thread_id"], w["maya"]["userId"]],
    )
    assert (row["active"], row["sync"]) == (True, False)
    assert (await _group_post(api, w["maya"], w["thread_id"])).status_code == 204
    await db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [w["coach"]["providerId"], w["maya"]["userId"]])
    assert (await api.get(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(w["coach"]))).status_code == 200
    [row] = await db.db.query(
        "SELECT left_at IS NULL AS active FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [w["thread_id"], w["maya"]["userId"]]
    )
    assert row["active"] is True
    assert (await _group_post(api, w["maya"], w["thread_id"], "harassment")).status_code == 204


async def test_stranger_sees_zero_report_traces(api: httpx.AsyncClient) -> None:
    pair = await _direct_pair(api)
    ev = await _coach_msg(pair["thread_id"], pair["coach"]["userId"])
    parent = await on_the_phone(pair["parent"])
    assert (await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "spam", "evidenceMessageIds": [ev]})).status_code == 204
    stranger = await world.player("Stranger Danger")
    listed = await api.get("/v1/threads", headers=await on_the_phone(stranger))
    assert listed.status_code == 200, listed.text[:200]
    assert "pairBlocked" not in str(listed.json()) and "reported_user" not in str(listed.json())
    found = await api.post("/v1/threads/search", headers=await on_the_phone(stranger), json={"q": "Noah"})
    assert found.status_code == 200, found.text[:200]
    assert "pairBlocked" not in str(found.json()) and "message_reports" not in str(found.json())
    notes = await db.db.query("SELECT kind, title, body FROM notifications WHERE user_id = $1", [stranger["userId"]])
    assert notes == []


async def test_report_keeps_existing_booking(api: httpx.AsyncClient) -> None:
    pair = await _direct_pair(api)
    ev = await _coach_msg(pair["thread_id"], pair["coach"]["userId"])
    parent = await on_the_phone(pair["parent"])
    assert (await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "spam", "evidenceMessageIds": [ev]})).status_code == 204
    [booking] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1", [pair["session_id"]])
    assert booking["status"] == "confirmed"


async def test_group_report_row_survives_archive(api: httpx.AsyncClient) -> None:

    w = await _adult_world(api)
    assert (await _group_post(api, w["friends"][0], w["thread_id"])).status_code == 204
    for person in w["friends"]:
        assert (await api.post(f"/v1/threads/{w['thread_id']}/leave", headers=keyed(await on_the_phone(person)), json={})).status_code == 204
    assert (await api.post(f"/v1/threads/{w['thread_id']}/leave", headers=keyed(await on_the_phone(w["admin"])), json={})).status_code == 204
    assert await _group_row(w["thread_id"], w["friends"][0]["userId"]) == {"reason": "spam", "reported": None, "target": "group_conversation"}
