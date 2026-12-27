import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

THREADS = "/v1/threads"


async def _series(coach: dict, **changes: object) -> dict:
    wish = {"kind": "group", "capacity": 8, "priceCents": 0, "startTime": "18:00", "repeat_weekdays": [2], "end_date": world.in_days(30)}
    return await world.lesson(coach, **{**wish, **changes})


async def _sessions(offering_id: str) -> list[dict]:
    return await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])


async def _threads(offering_id: str) -> dict[str, str | None]:
    rows = await db.db.query("SELECT id, session_id FROM conversations WHERE kind = 'offering' AND offering_id = $1", [offering_id])
    out: dict[str, str | None] = {"series": None}
    for row in rows:
        if row["session_id"] is None:
            out["series"] = row["id"]
        else:
            out[row["session_id"]] = row["id"]
    return out


async def _follow_both(first: dict, second: dict) -> None:
    from app.domains.connections.service.follows import follow

    await follow(db.db, first, second["userId"], "tap")
    await follow(db.db, second, first["userId"], "tap")


async def _setup(api: httpx.AsyncClient) -> dict:
    from app.domains.chat.service import class_mode

    coach = await world.coach()
    assert coach["providerId"] is not None
    maya = await world.player("Maya Member")
    dave = await world.player("Dave Guest")
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering_id])
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    sessions = await _sessions(offering_id)
    assert len(sessions) >= 2
    await _follow_both(coach, maya)
    await _follow_both(coach, dave)
    return {"coach": coach, "maya": maya, "dave": dave, "offering_id": offering_id, "sessions": sessions}


async def _book(api: httpx.AsyncClient, mine: dict[str, str], session_id: str) -> str:
    from uuid import uuid4

    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]["id"]


def _ref(thread_id: str, coach_id: str, user_id: str) -> str:
    from app.domains.chat.service.adult_group_ref import member_ref

    return member_ref(thread_id, coach_id, user_id)


async def test_add_to_date_chat(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_members

    part = await _setup(api)
    coach, dave = part["coach"], part["dave"]
    sessions = part["sessions"]
    threads = await _threads(part["offering_id"])
    assert threads["series"] is not None
    date_thread = threads[sessions[0]["id"]]
    assert date_thread is not None
    done = await class_members.add_offering_members(db.db, coach, {"threadId": date_thread, "userIds": [dave["userId"]]})
    assert done["memberCount"] >= 2
    seen = (await api.get(f"{THREADS}/{threads['series']}/dates", headers=await on_the_phone(dave))).json()["dates"]
    assert [row["sessionId"] for row in seen] == [sessions[0]["id"]]
    assert seen[0]["threadId"] == date_thread
    assert await db.db.query("SELECT id FROM bookings WHERE booked_by_user_id = $1", [dave["userId"]]) == []


async def test_add_to_general_chat(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_members

    part = await _setup(api)
    coach, dave = part["coach"], part["dave"]
    threads = await _threads(part["offering_id"])
    assert threads["series"] is not None
    await class_members.add_offering_members(db.db, coach, {"threadId": threads["series"], "userIds": [dave["userId"]]})
    seen = (await api.get(f"{THREADS}/{threads['series']}/dates", headers=await on_the_phone(dave))).json()["dates"]
    assert seen == []


async def test_remove_from_date_chat(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_members

    part = await _setup(api)
    coach, maya = part["coach"], part["maya"]
    sessions = part["sessions"]
    threads = await _threads(part["offering_id"])
    assert threads["series"] is not None
    maya_phone = await on_the_phone(maya)
    await _book(api, maya_phone, sessions[0]["id"])
    await _book(api, maya_phone, sessions[1]["id"])
    date_thread = threads[sessions[0]["id"]]
    assert date_thread is not None
    assert threads["series"] is not None
    await api.get(f"{THREADS}/{threads['series']}/dates", headers=await on_the_phone(coach))
    ref = _ref(date_thread, coach["userId"], maya["userId"])
    await class_members.remove_offering_member(db.db, coach, {"threadId": date_thread, "memberRef": ref})
    seen = (await api.get(f"{THREADS}/{threads['series']}/dates", headers=maya_phone)).json()["dates"]
    assert sessions[0]["id"] not in [row["sessionId"] for row in seen]
    assert sessions[1]["id"] in [row["sessionId"] for row in seen]
    [member] = await db.db.query(
        "SELECT left_reason AS reason FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [date_thread, maya["userId"]]
    )
    assert member["reason"] == "removed"
    assert len(await db.db.query("SELECT id FROM bookings WHERE booked_by_user_id = $1 AND status = 'confirmed'", [maya["userId"]])) == 2
    await class_members.add_offering_members(db.db, coach, {"threadId": date_thread, "userIds": [maya["userId"]]})
    again = (await api.get(f"{THREADS}/{threads['series']}/dates", headers=maya_phone)).json()["dates"]
    assert sessions[0]["id"] in [row["sessionId"] for row in again]


async def test_remove_from_general_chat(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_members

    part = await _setup(api)
    coach, maya = part["coach"], part["maya"]
    sessions = part["sessions"]
    threads = await _threads(part["offering_id"])
    assert threads["series"] is not None
    maya_phone = await on_the_phone(maya)
    await _book(api, maya_phone, sessions[0]["id"])
    assert threads["series"] is not None
    await api.get(f"{THREADS}/{threads['series']}/dates", headers=await on_the_phone(coach))
    ref = _ref(threads["series"], coach["userId"], maya["userId"])
    await class_members.remove_offering_member(db.db, coach, {"threadId": threads["series"], "memberRef": ref})
    assert (
        await db.db.query(
            "SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL",
            [threads["series"], maya["userId"]],
        )
        == []
    )
    seen = (await api.get(f"{THREADS}/{threads['series']}/dates", headers=maya_phone)).json()["dates"]
    assert sessions[0]["id"] in [row["sessionId"] for row in seen]


async def test_add_refusals(api: httpx.AsyncClient) -> None:
    from app.core.errors import AppError
    from app.domains.chat.service import class_members
    from app.domains.chat.service.threads import direct_thread

    part = await _setup(api)
    coach, maya, dave = part["coach"], part["maya"], part["dave"]
    threads = await _threads(part["offering_id"])
    assert threads["series"] is not None
    try:
        await class_members.add_offering_members(db.db, maya, {"threadId": threads["series"], "userIds": [dave["userId"]]})
        raise SystemExit("coach check missing")
    except AppError as error:
        assert (error.status, error.details.get("reason")) == (403, "not_class_coach")
    stranger = await world.player("Stranger Sam")
    try:
        await class_members.add_offering_members(db.db, coach, {"threadId": threads["series"], "userIds": [stranger["userId"]]})
        raise SystemExit("connected check missing")
    except AppError as error:
        assert error.status == 404
    assert coach["providerId"] is not None
    direct = await direct_thread(db.db, coach["providerId"], dave["userId"])
    assert (await api.put(f"/v1/threads/{direct}/block", headers=await on_the_phone(dave))).status_code == 204
    try:
        await class_members.add_offering_members(db.db, coach, {"threadId": threads["series"], "userIds": [dave["userId"]]})
        raise SystemExit("block check missing")
    except AppError as error:
        assert error.status == 404
    try:
        await class_members.add_offering_members(db.db, coach, {"threadId": direct, "userIds": [maya["userId"]]})
        raise SystemExit("kind check missing")
    except AppError as error:
        assert error.status == 404


async def test_remove_refusals(api: httpx.AsyncClient) -> None:
    from app.core.errors import AppError
    from app.domains.chat.service import class_members

    part = await _setup(api)
    coach, maya = part["coach"], part["maya"]
    threads = await _threads(part["offering_id"])
    assert threads["series"] is not None
    ref = "abcdefghijklmnopqrstuv"
    try:
        await class_members.remove_offering_member(db.db, maya, {"threadId": threads["series"], "memberRef": ref})
        raise SystemExit("coach check missing")
    except AppError as error:
        assert (error.status, error.details.get("reason")) == (403, "not_class_coach")
    try:
        await class_members.remove_offering_member(db.db, coach, {"threadId": threads["series"], "memberRef": "abcdefghijklmnopqrstuv"})
        raise SystemExit("member check missing")
    except AppError as error:
        assert error.status == 404


async def test_removed_stays_out_after_rebooking(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_members

    part = await _setup(api)
    coach, maya = part["coach"], part["maya"]
    sessions = part["sessions"]
    threads = await _threads(part["offering_id"])
    assert threads["series"] is not None
    maya_phone = await on_the_phone(maya)
    booking = await _book(api, maya_phone, sessions[0]["id"])
    date_thread = threads[sessions[0]["id"]]
    assert date_thread is not None
    assert threads["series"] is not None
    await api.get(f"{THREADS}/{threads['series']}/dates", headers=await on_the_phone(coach))
    ref = _ref(date_thread, coach["userId"], maya["userId"])
    await class_members.remove_offering_member(db.db, coach, {"threadId": date_thread, "memberRef": ref})
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [booking])
    await _book(api, maya_phone, sessions[0]["id"])
    seen = (await api.get(f"{THREADS}/{threads['series']}/dates", headers=maya_phone)).json()["dates"]
    assert sessions[0]["id"] not in [row["sessionId"] for row in seen]
    [member] = await db.db.query(
        'SELECT left_at AS "leftAt" FROM conversation_members WHERE conversation_id = $1 AND user_id = $2', [date_thread, maya["userId"]]
    )
    assert member["leftAt"] is not None
