from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _series_with_dates(coach) -> tuple:
    from app.domains.chat.service import class_mode

    made = await world.lesson(coach, kind="group", capacity=8, priceCents=0, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(30))
    offering_id = made["offering"]["id"]
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering_id])
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    assert len(sessions) >= 2
    [series] = await db.db.query("SELECT id FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL", [offering_id])
    return offering_id, [s["id"] for s in sessions], series["id"]


async def _open(api: httpx.AsyncClient, me: dict[str, str], session_id: str) -> str:
    opened = await api.post(THREADS, headers=_new(me), json={"sessionId": session_id})
    assert opened.status_code == 201, opened.text[:200]
    return opened.json()["threadId"]


async def test_class_is_one_row_with_sums(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Series")
    parent = await world.player("Dave Series")
    offering_id, sessions, series_id = await _series_with_dates(coach)
    for session_id in sessions[:2]:
        await world.booked(parent, session_id)
    mine, theirs = await on_the_phone(parent), await on_the_phone(coach)
    first = await _open(api, mine, sessions[0])
    second = await _open(api, mine, sessions[1])
    await api.post(f"{THREADS}/{first}/messages", headers=_new(mine), json={"body": "first date"})
    await api.post(f"{THREADS}/{second}/messages", headers=_new(mine), json={"body": "second date"})
    listed = await api.get(THREADS, headers=theirs)
    assert listed.status_code == 200, listed.text[:200]
    rows = [t for t in listed.json()["items"] if t["offeringId"] == offering_id]
    assert [(t["id"], t["sessionId"]) for t in rows] == [(series_id, None)]
    assert (rows[0]["lastMessage"], rows[0]["unread"]) == ("second date", 2)
    assert rows[0]["datesCount"] == len(sessions)
    seen = await api.get(f"{THREADS}/{series_id}/messages", headers=theirs)
    assert seen.status_code == 200, seen.text[:200]


async def test_one_chat_class_is_one_row_without_per_date_rows(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_mode

    coach = await world.coach("Coach Series")
    parent = await world.player("Dave Series")
    made = await world.lesson(coach, kind="group", capacity=8, priceCents=0, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(30))
    offering_id = made["offering"]["id"]
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    await world.booked(parent, session["id"])
    mine, theirs = await on_the_phone(parent), await on_the_phone(coach)
    [series] = await db.db.query("SELECT id FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL", [offering_id])
    await api.post(f"{THREADS}/{series['id']}/messages", headers=_new(mine), json={"body": "hello class"})
    listed = await api.get(THREADS, headers=theirs)
    rows = [t for t in listed.json()["items"] if t["offeringId"] == offering_id]
    assert len(rows) == 1
    assert (rows[0]["lastMessage"], rows[0]["unread"], rows[0]["sessionId"]) == ("hello class", 1, None)


async def test_list_shows_update_sentences(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Sentence")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    parent = await world.player("Dave Sentence")
    kid = await world.junior(parent, "Noah Sentence", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    made = await world.lesson(coach, kind="group", audience="all", capacity=8, priceCents=0, startTime="18:00")
    offering_id = made["offering"]["id"]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    mine, theirs = await on_the_phone(parent), await on_the_phone(coach)
    await world.booked(parent, session["id"], playerIds=[kid["id"]], method="cash")
    coach_rows = (await api.get(THREADS, headers=theirs)).json()["items"]
    [direct] = [t for t in coach_rows if t["kind"] == "direct"]
    assert "Noah" in direct["lastMessage"] and direct["lastMessage"] != "Booking confirmed"
    parent_rows = (await api.get(THREADS, headers=mine)).json()["items"]
    [mine_direct] = [t for t in parent_rows if t["kind"] == "direct"]
    assert "Noah" in mine_direct["lastMessage"] and mine_direct["lastMessage"].startswith("Noah’s spot in ")
