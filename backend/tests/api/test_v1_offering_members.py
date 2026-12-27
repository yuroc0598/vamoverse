from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service.threads import sync_members
from tests import world
from tests.api.people import on_the_phone, refusal

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _setup() -> dict:
    from app.domains.chat.service import class_mode
    from app.domains.connections.service.follows import follow

    coach = await world.coach()
    assert coach["providerId"] is not None
    maya = await world.player("Maya Member")
    dave = await world.player("Dave Guest")
    made = await world.lesson(coach, kind="group", capacity=8, priceCents=0, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(30))
    offering_id = made["offering"]["id"]
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering_id])
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    [thread] = await db.db.query("SELECT id FROM conversations WHERE kind = 'offering' AND session_id = $1", [session["id"]])
    for first, second in ((coach, maya), (coach, dave)):
        await follow(db.db, first, second["userId"], "tap")
        await follow(db.db, second, first["userId"], "tap")
    return {"coach": coach, "maya": maya, "dave": dave, "thread": thread["id"], "session": session["id"]}


def _ref(thread_id: str, coach_id: str, user_id: str) -> str:
    from app.domains.chat.service.adult_group_ref import member_ref

    return member_ref(thread_id, coach_id, user_id)


async def _left(thread_id: str, user_id: str):
    [row] = await db.db.query("SELECT left_at FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread_id, user_id])
    return row["left_at"]


async def test_coach_adds_and_sync_keeps(api: httpx.AsyncClient) -> None:
    part = await _setup()
    coach = await on_the_phone(part["coach"])
    done = await api.post(f"{THREADS}/{part['thread']}/members", headers=_new(coach), json={"userIds": [part["dave"]["userId"]]})
    assert done.status_code == 200, done.text[:200]
    assert done.json()["memberCount"] >= 2
    await sync_members(db.db, part["thread"], "offering")
    assert await _left(part["thread"], part["dave"]["userId"]) is None


async def test_non_coach_add_refused(api: httpx.AsyncClient) -> None:
    part = await _setup()
    mine = await on_the_phone(part["maya"])
    done = await api.post(f"{THREADS}/{part['thread']}/members", headers=_new(mine), json={"userIds": [part["dave"]["userId"]]})
    assert refusal(done) == (403, "forbidden", "not_class_coach")


async def test_coach_removes_and_sync_keeps_out(api: httpx.AsyncClient) -> None:
    part = await _setup()
    coach = await on_the_phone(part["coach"])
    await api.post(f"{THREADS}/{part['thread']}/members", headers=_new(coach), json={"userIds": [part["dave"]["userId"], part["maya"]["userId"]]})
    ref = _ref(part["thread"], part["coach"]["userId"], part["maya"]["userId"])
    gone = await api.delete(f"{THREADS}/{part['thread']}/members/{ref}", headers=coach)
    assert gone.status_code == 204, gone.text[:200]
    await sync_members(db.db, part["thread"], "offering")
    assert await _left(part["thread"], part["maya"]["userId"]) is not None
    assert await _left(part["thread"], part["dave"]["userId"]) is None


async def test_left_member_not_reseated(api: httpx.AsyncClient) -> None:
    part = await _setup()
    coach = await on_the_phone(part["coach"])
    await api.post(f"{THREADS}/{part['thread']}/members", headers=_new(coach), json={"userIds": [part["dave"]["userId"]]})
    left = await api.post(f"{THREADS}/{part['thread']}/leave", headers=_new(await on_the_phone(part["dave"])), json={})
    assert left.status_code == 204, left.text[:200]
    await sync_members(db.db, part["thread"], "offering")
    assert await _left(part["thread"], part["dave"]["userId"]) is not None


async def test_coach_sees_ref_for_others_only(api: httpx.AsyncClient) -> None:
    part = await _setup()
    coach = await on_the_phone(part["coach"])
    await api.post(f"{THREADS}/{part['thread']}/members", headers=_new(coach), json={"userIds": [part["maya"]["userId"]]})
    seen = await api.get(f"{THREADS}/{part['thread']}/members", headers=coach)
    assert seen.status_code == 200, seen.text[:200]
    by_label = {m["label"]: m for m in seen.json()["members"]}
    assert by_label["Maya Member"]["ref"] == _ref(part["thread"], part["coach"]["userId"], part["maya"]["userId"])
    assert "ref" not in by_label.get("Alex Rivera", {})
    mine = await api.get(f"{THREADS}/{part['thread']}/members", headers=await on_the_phone(part["maya"]))
    assert all("ref" not in m for m in mine.json()["members"])


async def test_removed_maya_keeps_booking(api: httpx.AsyncClient) -> None:
    part = await _setup()
    await world.booked(part["maya"], part["session"])
    [before] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [part["session"], part["maya"]["userId"]])
    coach = await on_the_phone(part["coach"])
    seen = await api.get(f"{THREADS}/{part['thread']}/members", headers=coach)
    ref = next(m["ref"] for m in seen.json()["members"] if m["label"] == "Maya Member")
    gone = await api.delete(f"{THREADS}/{part['thread']}/members/{ref}", headers=coach)
    assert gone.status_code == 204, gone.text[:200]
    [after] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [part["session"], part["maya"]["userId"]])
    assert (await _left(part["thread"], part["maya"]["userId"])) is not None
    assert after["status"] == before["status"]


async def test_coach_opens_repeating_one_mode_chat(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Repeat")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Repeat")
    made = await world.lesson(coach, kind="group", capacity=8, priceCents=0, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(30))
    offering_id = made["offering"]["id"]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    await world.booked(maya, session["id"], playerIds=[player["id"]], method="cash")
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(coach)), json={"offeringId": offering_id})
    assert opened.status_code in (200, 201), opened.text[:200]
    again = await api.post("/v1/threads", headers=_new(await on_the_phone(maya)), json={"offeringId": offering_id})
    assert again.status_code in (200, 201), again.text[:200]
    assert again.json()["threadId"] == opened.json()["threadId"]
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering_id])
    dated = await api.post("/v1/threads", headers=_new(await on_the_phone(coach)), json={"offeringId": offering_id})
    assert dated.status_code == 404
