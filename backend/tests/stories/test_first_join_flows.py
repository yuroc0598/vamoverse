import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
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


async def test_request_then_approve_decides_at_approval(api: httpx.AsyncClient) -> None:
    teacher, session_id, offering_id = await _clinic()
    teacher_phone = await on_the_phone(teacher)
    on = await world.player("Maya Chen")
    off = await world.player("Sam Okafor")
    on_phone = await on_the_phone(on)
    off_phone = await on_the_phone(off)
    assert (await api.patch("/v1/me/account", headers=on_phone, json={"showNameInNewGroups": True})).status_code == 200
    first = await api.post("/v1/bookings", headers=on_phone, json={"sessionId": session_id})
    second = await api.post("/v1/bookings", headers=off_phone, json={"sessionId": session_id})
    assert first.status_code == 201 and second.status_code == 201, (first.text[:200], second.text[:200])
    assert first.json()["booking"]["status"] == "requested"
    assert await _decisions(on["userId"]) == []
    assert (await api.patch("/v1/me/account", headers=on_phone, json={"showNameInNewGroups": False})).status_code == 200
    assert (await api.patch("/v1/me/account", headers=off_phone, json={"showNameInNewGroups": True})).status_code == 200
    for booking in (first.json()["booking"], second.json()["booking"]):
        approved = await api.post(f"/v1/coach/bookings/{booking['id']}/approve", headers=keyed(teacher_phone), json={})
        assert approved.status_code == 200, approved.text[:200]
    [decided_off] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [on["userId"], offering_id])
    [decided_on] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [off["userId"], offering_id])
    assert decided_off["show"] is False
    assert decided_on["show"] is True


async def test_camp_signup_decides_for_each_player(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await api.patch("/v1/coach/pay-methods", headers=await on_the_phone(teacher), json={"venmoHandle": "alex-tennis"})
    made = await api.post(
        "/v1/host/events",
        headers=keyed(await on_the_phone(teacher)),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Camp",
            "audience": "juniors",
            "capacity": 10,
            "ageMin": 8,
            "ageMax": 14,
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
    parent = await world.player("Dave Kim")
    kid = await world.junior(parent, "Leo Kim", 2016)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    parent_phone = await on_the_phone(parent)
    assert (await api.patch("/v1/me/account", headers=parent_phone, json={"showNameInNewGroups": True})).status_code == 200
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_phone),
        json={"optionId": option_id, "photoConsent": True, "method": "venmo", "entries": [{"playerId": kid["id"], "optionId": option_id}]},
    )
    assert signed.status_code == 201, signed.text[:300]
    [kid_decision] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [parent["userId"], event_id])
    assert kid_decision["show"] is False


async def test_group_add_decides_from_the_current_setting(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    maya_phone = await on_the_phone(maya)
    sam_phone = await on_the_phone(sam)
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": True})).status_code == 200
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    for headers in (maya_phone, sam_phone):
        booked = await api.post("/v1/bookings", headers=headers, json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    maya_self = (await api.get("/v1/players", headers=maya_phone)).json()["items"][0]
    sam_self = (await api.get("/v1/players", headers=await on_the_phone(sam))).json()["items"][0]
    made = await api.post("/v1/coach/groups", headers=keyed(await on_the_phone(teacher)), json={"name": "Crew", "playerIds": [maya_self["id"], sam_self["id"]]})
    assert made.status_code == 201, made.text[:200]
    thread_id = made.json()["groupId"]
    [row] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [maya["userId"], thread_id])
    assert row["show"] is True
    [sam_row] = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [sam["userId"], thread_id])
    assert sam_row["show"] is False
