import httpx

from app.core import db
from app.core.ids import new_id
from app.domains.bookings.repo import lesson_requests as repo
from app.domains.bookings.service.lesson_requests import mint_lesson_version
from tests import world
from tests.api.people import on_the_phone


async def _asked() -> tuple[str, dict, dict, dict]:
    teacher = await world.coach("Alex Lesson")
    parent = await world.player("Maya Lesson")
    kid = await world.junior(parent, "Noah Lesson", 2016)
    request_id = new_id("lrq")
    await db.db.query(repo.INSERT, [request_id, teacher["providerId"], kid["id"], parent["userId"], "private"])
    return request_id, teacher, parent, kid


def _open(items: list[dict], rid: str) -> dict:
    return next(i for i in items if i["id"] == f"lesson:{rid}" and i["state"] == "open")


def _done(items: list[dict], rid: str) -> dict:
    return next(i for i in items if i["id"] == f"lesson:{rid}" and i["state"] == "done")


async def test_lesson_request_only_in_coach_todo(api: httpx.AsyncClient, database: db.Db) -> None:
    rid, teacher, parent, _kid = await _asked()
    await db.db.query("UPDATE users SET avatar_url = 'https://img.test/maya.png' WHERE id = $1", [parent["userId"]])
    [kid_id] = [r["id"] for r in await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1", [parent["userId"]])]
    await db.db.query("INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, 'booking')", [teacher["providerId"], kid_id])
    coach_items = (await api.get("/v1/todo/thread", headers=await on_the_phone(teacher))).json()["open"]
    mine = _open(coach_items, rid)
    assert mine["group"] == "reply"
    assert mine["title"] == "Maya Lesson wants a private lesson"
    assert mine["context"].startswith("Noah \u00b7 ")
    decline = next(a for a in mine["actions"] if a["key"] == "decline")
    assert decline["confirm"]["text"].startswith("Maya is told. Nothing is booked or charged.")
    card = mine["lessonRequest"]
    assert (card["requestId"], card["state"], card["kind"]) == (rid, "open", "private")
    assert card["player"]["name"] == "Noah Lesson" and card["askedBy"]["name"] == "Maya Lesson"
    assert card["askedBy"]["photoUrl"] == "https://img.test/maya.png"
    assert card["allowed"] == ["pick_time", "add_to_waitlist", "decline"]
    assert mine["days"] == [] and mine["sessionKind"] == "lesson"
    assert [a["key"] for a in mine["actions"]] == ["pick_time", "add_to_waitlist", "decline"]
    family_items = (await api.get("/v1/todo/thread", headers=await on_the_phone(parent))).json()["open"]
    assert not [i for i in family_items if i["id"] == f"lesson:{rid}"]


async def test_lesson_decline_done_both_sides(api: httpx.AsyncClient, database: db.Db) -> None:
    rid, teacher, parent, _kid = await _asked()
    coach = await on_the_phone(teacher)
    declined = await api.post(
        f"/v1/coach/lesson-requests/{rid}/decline",
        headers={**coach, "Idempotency-Key": new_id("once")},
        json={"version": mint_lesson_version(rid, "requested")},
    )
    assert declined.status_code == 200, declined.text[:200]
    coach_thread = (await api.get("/v1/todo/thread?includeDone=true", headers=coach)).json()
    assert not [i for i in coach_thread["open"] if i["id"] == f"lesson:{rid}"]
    assert _done(coach_thread["done"], rid)["outcome"] == "Declined Maya\u2019s request"
    family_items = (await api.get("/v1/todo/thread?includeDone=true", headers=await on_the_phone(parent))).json()["done"]
    got = _done(family_items, rid)
    assert got["outcome"] == "Alex declined your request"
    assert got["title"] == "You asked for a private lesson for Noah"


async def test_lesson_take_back_done_both_sides(api: httpx.AsyncClient, database: db.Db) -> None:
    rid, teacher, parent, _kid = await _asked()
    phone = await on_the_phone(parent)
    back = await api.post(
        f"/v1/lesson-requests/{rid}/take-back", headers={**phone, "Idempotency-Key": new_id("once")}, json={"version": mint_lesson_version(rid, "requested")}
    )
    assert back.status_code == 200, back.text[:200]
    family_items = (await api.get("/v1/todo/thread?includeDone=true", headers=phone)).json()["done"]
    assert _done(family_items, rid)["outcome"] == "You took the request back"
    coach_items = (await api.get("/v1/todo/thread?includeDone=true", headers=await on_the_phone(teacher))).json()["done"]
    assert _done(coach_items, rid)["outcome"] == "Maya took the request back"
