import httpx

from app.core import db
from app.core.ids import new_id
from app.domains.bookings.repo import lesson_requests as repo
from tests import world
from tests.api.people import on_the_phone
from tests.bookings.test_invite_facts import _ensure_client, _invite_to_session


async def _pair() -> tuple[dict, dict, dict, str]:
    teacher = await world.coach("Alex Invite")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-invite' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Invite")
    kid = await world.junior(parent, "Noah Invite", 2016)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [lesson["offering"]["id"]])
    return teacher, parent, kid, session["id"]


async def _ask(teacher: dict, parent: dict, kid: dict) -> str:
    request_id = new_id("lrq")
    await db.db.query(repo.INSERT, [request_id, teacher["providerId"], kid["id"], parent["userId"], "private"])
    return request_id


async def _coach_open(api: httpx.AsyncClient, teacher: dict, rid: str) -> list[dict]:
    items = (await api.get("/v1/todo/thread", headers=await on_the_phone(teacher))).json()["open"]
    return [i for i in items if i["id"] == f"lesson:{rid}"]


async def test_older_invite_does_not_answer_request(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, parent, kid, session_id = await _pair()
    await _invite_to_session(api, teacher, parent, session_id, kid["id"])
    rid = await _ask(teacher, parent, kid)
    [mine] = await _coach_open(api, teacher, rid)
    assert mine["lessonRequest"]["state"] == "open"
    pick = next(a for a in mine["actions"] if a["key"] == "pick_time")
    assert pick["path"] == f"/offerings/new?for={kid['id']}&kind=private&request={rid}&from=/messages/todo"


async def test_newer_invite_answers_request(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, parent, kid, session_id = await _pair()
    rid = await _ask(teacher, parent, kid)
    assert await _coach_open(api, teacher, rid) != []
    await _invite_to_session(api, teacher, parent, session_id, kid["id"])
    assert await _coach_open(api, teacher, rid) == []


async def test_invite_with_request_ties_and_answers(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, parent, kid, session_id = await _pair()
    await _ensure_client(api, teacher, parent, kid["id"])
    rid = await _ask(teacher, parent, kid)
    assert await _coach_open(api, teacher, rid) != []
    coach = await on_the_phone(teacher)
    made = await api.post(
        f"/v1/coach/sessions/{session_id}/invites",
        headers={"Idempotency-Key": new_id("once"), **coach},
        json={"playerId": kid["id"], "lessonRequestId": rid},
    )
    assert made.status_code == 201, made.text[:300]
    [row] = await db.db.query("SELECT status, invite_booking_id FROM lesson_requests WHERE id = $1", [rid])
    assert (row["status"], row["invite_booking_id"]) == ("invited", made.json()["bookingId"])
    assert await _coach_open(api, teacher, rid) == []


async def test_invite_with_wrong_request_fails(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, parent, kid, session_id = await _pair()
    await _ensure_client(api, teacher, parent, kid["id"])
    rid = await _ask(teacher, parent, kid)
    other_parent = await world.player("Zoe Wrong")
    other_kid = await world.junior(other_parent, "Max Wrong", 2016)
    await _ensure_client(api, teacher, other_parent, other_kid["id"])
    coach = await on_the_phone(teacher)
    denied = await api.post(
        f"/v1/coach/sessions/{session_id}/invites",
        headers={"Idempotency-Key": new_id("once"), **coach},
        json={"playerId": other_kid["id"], "lessonRequestId": rid},
    )
    assert denied.status_code == 400, denied.text[:300]
    assert denied.json()["error"]["details"]["reason"] == "lesson_request_mismatch"
    [row] = await db.db.query("SELECT status FROM lesson_requests WHERE id = $1", [rid])
    assert row["status"] == "requested"
    assert await _coach_open(api, teacher, rid) != []
