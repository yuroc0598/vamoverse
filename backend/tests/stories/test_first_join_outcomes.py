import asyncio

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, on_this_page
from tests.stories.conftest import keyed


async def _clinic() -> tuple[dict, str, str]:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(
        teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all", levelSystem="ntrp", levelMin=3.5, levelMax=4.5
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    return teacher, session["id"], offering["offering"]["id"]


async def _decisions(user_id: str) -> list:
    return await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1", [user_id])


async def test_block_between_request_and_approval_leaves_no_decision(api: httpx.AsyncClient) -> None:
    teacher, session_id, offering_id = await _clinic()
    teacher_phone = await on_the_phone(teacher)
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    assert (await api.patch("/v1/me/account", headers=phone, json={"showNameInNewGroups": True})).status_code == 200
    made = await api.post("/v1/bookings", headers=phone, json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:200]
    assert made.json()["booking"]["status"] == "requested"
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], me["userId"]])
    approved = await api.post(f"/v1/coach/bookings/{made.json()['booking']['id']}/approve", headers=keyed(teacher_phone), json={})
    assert approved.status_code in (200, 201, 403, 404), approved.text[:200]
    assert await _db.db.query("SELECT 1 FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [me["userId"], offering_id]) == []


async def test_approving_twice_decides_once(api: httpx.AsyncClient) -> None:
    teacher, session_id, offering_id = await _clinic()
    teacher_phone = await on_the_phone(teacher)
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    assert (await api.patch("/v1/me/account", headers=phone, json={"showNameInNewGroups": True})).status_code == 200
    made = await api.post("/v1/bookings", headers=phone, json={"sessionId": session_id})
    assert made.json()["booking"]["status"] == "requested"
    first = await api.post(f"/v1/coach/bookings/{made.json()['booking']['id']}/approve", headers=keyed(teacher_phone), json={})
    assert first.status_code in (200, 201), first.text[:200]
    second = await api.post(f"/v1/coach/bookings/{made.json()['booking']['id']}/approve", headers=keyed(teacher_phone), json={})
    assert second.status_code in (200, 201, 409), second.text[:200]
    joins = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [me["userId"], offering_id])
    assert joins == [{"show": True}]


async def test_past_membership_blocks_a_later_decision(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all", repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 2", [offering["offering"]["id"]])
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    assert (await api.patch("/v1/me/account", headers=phone, json={"showNameInNewGroups": True})).status_code == 200
    first = await api.post("/v1/bookings", headers=phone, json={"sessionId": sessions[0]["id"]})
    assert first.status_code == 201, first.text[:200]
    [thread] = [t for t in (await api.get("/v1/threads", headers=phone)).json()["items"] if t["kind"] == "offering"]
    await _db.db.query("DELETE FROM chat_first_join WHERE user_id = $1", [me["userId"]])
    await _db.db.query("UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2", [thread["id"], me["userId"]])
    second = await api.post("/v1/bookings", headers=phone, json={"sessionId": sessions[1]["id"]})
    assert second.status_code == 201, second.text[:200]
    assert await _decisions(me["userId"]) == []


async def test_group_removal_tombstones_off_and_readd_stays_off(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Chen")
    maya_phone = await on_the_phone(maya)
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": True})).status_code == 200
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:200]
    maya_self = (await api.get("/v1/players", headers=maya_phone)).json()["items"][0]
    teacher_phone = await on_the_phone(teacher)
    made = await api.post("/v1/coach/groups", headers=keyed(teacher_phone), json={"name": "Crew", "playerIds": [maya_self["id"]]})
    assert made.status_code == 201, made.text[:200]
    group_id = made.json()["groupId"]
    await _db.db.query("DELETE FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [maya["userId"], group_id])
    removed = await api.post(f"/v1/coach/groups/{group_id}/members/remove", headers=keyed(teacher_phone), json={"playerIds": [maya_self["id"]]})
    assert removed.status_code in (200, 204), removed.text[:200]
    [tomb] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [maya["userId"], group_id])
    assert tomb["show"] is False
    added = await api.post(f"/v1/coach/groups/{group_id}/members", headers=keyed(teacher_phone), json={"playerIds": [maya_self["id"]]})
    assert added.status_code in (200, 201, 204), added.text[:200]
    [still] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [maya["userId"], group_id])
    assert still["show"] is False


async def test_missing_migration_marker_leaves_group_add_undecided(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Chen")
    maya_phone = await on_the_phone(maya)
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": True})).status_code == 200
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    assert (await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session["id"]})).status_code == 201
    maya_self = (await api.get("/v1/players", headers=maya_phone)).json()["items"][0]
    made = await api.post("/v1/coach/groups", headers=keyed(await on_the_phone(teacher)), json={"name": "Crew", "playerIds": [maya_self["id"]]})
    assert made.status_code == 201, made.text[:200]
    await _db.db.query("DELETE FROM schema_migrations WHERE version = '0070_chat_first_join.sql'")
    try:
        other = await world.player("Sam Okafor")
        other_phone = await on_the_phone(other)
        assert (await api.patch("/v1/me/account", headers=other_phone, json={"showNameInNewGroups": True})).status_code == 200
        assert (await api.post("/v1/bookings", headers=other_phone, json={"sessionId": session["id"]})).status_code == 201
        other_self = (await api.get("/v1/players", headers=other_phone)).json()["items"][0]
        added = await api.post(
            f"/v1/coach/groups/{made.json()['groupId']}/members", headers=keyed(await on_the_phone(teacher)), json={"playerIds": [other_self["id"]]}
        )
        assert added.status_code in (200, 201, 204), added.text[:200]
        assert await _db.db.query("SELECT 1 FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [other["userId"], made.json()["groupId"]]) == []
    finally:
        await _db.db.query("INSERT INTO schema_migrations (version) VALUES ('0070_chat_first_join.sql')")


async def test_each_offering_decides_for_its_own_chat(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    first_offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all", startTime="18:00")
    second_offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all", startTime="19:00")
    [first_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [first_offering["offering"]["id"]])
    [second_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [second_offering["offering"]["id"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    maya_phone = await on_the_phone(maya)
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": True})).status_code == 200
    assert (await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": first_session["id"]})).status_code == 201
    assert (await api.post("/v1/bookings", headers=await on_the_phone(sam), json={"sessionId": second_session["id"]})).status_code == 201
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": False})).status_code == 200
    assert (await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": second_session["id"]})).status_code == 201
    [on_decision] = await _db.db.query(
        "SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [maya["userId"], first_offering["offering"]["id"]]
    )
    [off_decision] = await _db.db.query(
        "SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [maya["userId"], second_offering["offering"]["id"]]
    )
    assert (on_decision["show"], off_decision["show"]) == (True, False)


async def test_lost_adult_standing_ignores_the_decision(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    session_id = session["id"]
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    maya_phone = await on_the_phone(maya)
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": True})).status_code == 200
    assert (await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session_id})).status_code == 201
    assert (await api.post("/v1/bookings", headers=await on_the_phone(sam), json={"sessionId": session_id})).status_code == 201
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [maya["userId"]])
    [thread] = [row for row in (await api.get("/v1/threads", headers=await on_the_phone(sam))).json()["items"] if row["kind"] == "offering"]
    body = await api.get(f"/v1/threads/{thread['id']}/members", headers=await on_this_page(sam))
    assert body.status_code == 200, body.text[:200]
    assert "Maya Chen" not in body.text


async def test_adult_camp_signup_decides_on(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await api.patch("/v1/coach/pay-methods", headers=await on_the_phone(teacher), json={"venmoHandle": "alex-tennis"})
    made = await api.post(
        "/v1/host/events",
        headers=keyed(await on_the_phone(teacher)),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Adult Camp",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": world.in_days(20), "endDate": world.in_days(22), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 20000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    event_id = made.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(await on_the_phone(teacher)), json={})).status_code in (200, 201)
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=await on_the_phone(teacher))).json()["options"][0]["id"]
    maya = await world.player("Maya Chen")
    maya_phone = await on_the_phone(maya)
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": True})).status_code == 200
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_phone),
        json={"optionId": option_id, "playerId": maya["playerId"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code == 201, signed.text[:300]
    [decision] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [maya["userId"], event_id])
    assert decision["show"] is True


async def test_removing_a_kid_tombstones_their_groups_off(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dana Cruz")
    parent_phone = await on_the_phone(parent)
    assert (await api.patch("/v1/me/account", headers=parent_phone, json={"showNameInNewGroups": True})).status_code == 200
    kid = await world.junior(parent, "Leo Cruz", 2014)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=parent_phone, json={"sessionId": session["id"], "playerIds": [kid["id"]]})
    assert booked.status_code == 201, booked.text[:200]
    made = await api.post("/v1/coach/groups", headers=keyed(await on_the_phone(teacher)), json={"name": "Crew", "playerIds": [kid["id"]]})
    assert made.status_code == 201, made.text[:200]
    group_id = made.json()["groupId"]
    await _db.db.query("DELETE FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [parent["userId"], group_id])
    cancelled = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/cancel", headers=parent_phone, json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    assert (await api.delete(f"/v1/players/{kid['id']}", headers=parent_phone)).status_code == 204
    [tomb] = await _db.db.query(
        "SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND kind = 'group' AND source_id = $2", [parent["userId"], group_id]
    )
    assert tomb["show"] is False


async def test_concurrent_approves_decide_once_without_errors(api: httpx.AsyncClient) -> None:

    teacher, session_id, offering_id = await _clinic()
    teacher_phone = await on_the_phone(teacher)
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    assert (await api.patch("/v1/me/account", headers=phone, json={"showNameInNewGroups": True})).status_code == 200
    made = await api.post("/v1/bookings", headers=phone, json={"sessionId": session_id})
    assert made.json()["booking"]["status"] == "requested"
    first, second = await asyncio.gather(
        api.post(f"/v1/coach/bookings/{made.json()['booking']['id']}/approve", headers=keyed(teacher_phone), json={}),
        api.post(f"/v1/coach/bookings/{made.json()['booking']['id']}/approve", headers=keyed(teacher_phone), json={}),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]
    joins = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [me["userId"], offering_id])
    assert joins == [{"show": True}]


async def test_group_member_lists_reject_emptiness(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Chen")
    maya_phone = await on_the_phone(maya)
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    assert (await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session["id"]})).status_code == 201
    maya_self = (await api.get("/v1/players", headers=maya_phone)).json()["items"][0]
    made = await api.post("/v1/coach/groups", headers=keyed(await on_the_phone(teacher)), json={"name": "Crew", "playerIds": [maya_self["id"]]})
    assert made.status_code in (200, 201), made.text[:200]
    group_id = made.json()["groupId"]
    assert (await api.post(f"/v1/coach/groups/{group_id}/members", headers=keyed(await on_the_phone(teacher)), json={"playerIds": []})).status_code == 422
    assert (
        await api.post(f"/v1/coach/groups/{group_id}/members/remove", headers=keyed(await on_the_phone(teacher)), json={"playerIds": []})
    ).status_code == 422


async def test_block_after_a_decision_keeps_it(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    assert (await api.patch("/v1/me/account", headers=phone, json={"showNameInNewGroups": True})).status_code == 200
    assert (await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"]})).status_code == 201
    [before] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1", [me["userId"]])
    assert before["show"] is True
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], me["userId"]])
    [after] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1", [me["userId"]])
    assert after == before


async def test_waitlisted_booking_decides_only_when_the_spot_is_taken(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=1, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    first = await world.player("First Fiona")
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    assert (await api.patch("/v1/me/account", headers=phone, json={"showNameInNewGroups": True})).status_code == 200
    assert (await api.post("/v1/bookings", headers=await on_the_phone(first), json={"sessionId": session["id"]})).status_code == 201
    waiting = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"]})
    assert waiting.status_code == 201, waiting.text[:200]
    assert waiting.json()["booking"]["status"] == "waitlisted"
    assert await _decisions(me["userId"]) == []
    [mine] = await _db.db.query("SELECT id FROM bookings WHERE booked_by_user_id = $1 AND session_id = $2", [first["userId"], session["id"]])
    cancelled = await api.post(f"/v1/bookings/{mine['id']}/cancel", headers=await on_the_phone(first), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    [offered] = await _db.db.query("SELECT id, status FROM bookings WHERE booked_by_user_id = $1 AND session_id = $2", [me["userId"], session["id"]])
    assert offered["status"] == "offered"
    assert await _decisions(me["userId"]) == []
    detail = (await api.get(f"/v1/bookings/{offered['id']}", headers=phone)).json()
    take = await api.post(f"/v1/bookings/{offered['id']}/take-offer", headers=keyed(phone), json={"version": detail["waitPlace"]["version"], "method": "cash"})
    assert take.status_code == 200, take.text[:300]
    [decision] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1", [me["userId"]])
    assert decision["show"] is True


async def test_blocked_registration_and_group_add_decide_nothing(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    assert (await api.patch("/v1/me/account", headers=phone, json={"showNameInNewGroups": True})).status_code == 200
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], me["userId"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    denied = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"]})
    assert denied.status_code in (403, 404), denied.text[:200]
    assert await _decisions(me["userId"]) == []
