from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _offering() -> tuple:
    teacher = await world.coach("Alex Count")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Count")
    noah = await world.junior(parent, "Noah Count", 2015)
    leo = await world.junior(parent, "Leo Count", 2017)
    mia = await world.junior(parent, "Mia Count", 2019)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"], mia["id"]]])
    made = await world.lesson(
        teacher, title="Counters", kind="group", audience="all", capacity=8, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(30)
    )
    offering_id = made["offering"]["id"]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    await world.booked(parent, session["id"], playerIds=[noah["id"], leo["id"], mia["id"]], method="cash")
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND player_id = $2", [session["id"], mia["id"]])
    return teacher, parent, offering_id, session["id"]


async def test_series_and_dates_count_players(api: httpx.AsyncClient) -> None:
    teacher, parent, offering_id, session_id = await _offering()
    listed = (await api.get("/v1/threads", headers=await on_the_phone(teacher))).json()
    [series] = [t for t in listed["items"] if t["kind"] == "offering" and t["offeringId"] == offering_id and t["sessionId"] is None]
    read = await api.get(f"/v1/threads/{series['id']}/messages", headers=await on_the_phone(teacher))
    assert read.json()["thread"]["players"] == 2
    read = await api.get(f"/v1/threads/{series['id']}/messages", headers=await on_the_phone(parent))
    assert read.json()["thread"]["players"] == 2
    dates = (await api.get(f"/v1/threads/{series['id']}/dates", headers=await on_the_phone(teacher))).json()
    [mine] = [d for d in dates["dates"] if d["sessionId"] == session_id]
    assert mine["players"] == 2
    assert all(d["players"] == 0 for d in dates["dates"] if d["sessionId"] != session_id)


async def test_camp_counts_players(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Campers")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Campers")
    noah = await world.junior(parent, "Noah Campers", 2015)
    leo = await world.junior(parent, "Leo Campers", 2017)
    mia = await world.junior(parent, "Mia Campers", 2019)
    camp = await world.camp(teacher, title="Count Camp", audience="juniors")
    await world.registered(parent, camp, playerId=noah["id"])
    await world.registered(parent, camp, playerId=leo["id"])
    await world.registered(parent, camp, playerId=mia["id"])
    await db.db.query("UPDATE event_registrations SET status = 'cancelled' WHERE player_id = $1", [mia["id"]])
    listed = (await api.get("/v1/threads", headers=await on_the_phone(teacher))).json()
    [event] = [t for t in listed["items"] if t["kind"] == "event" and t["eventId"] == camp["event"]["id"]]
    read = await api.get(f"/v1/threads/{event['id']}/messages", headers=await on_the_phone(teacher))
    assert read.json()["thread"]["players"] == 2
    dates = (await api.get(f"/v1/threads/{event['id']}/dates", headers=await on_the_phone(teacher))).json()
    assert len(dates["dates"]) > 0 and all(d["players"] == 2 for d in dates["dates"])


async def test_direct_chat_has_no_players(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Solo")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Solo")
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(parent)), json={"providerId": teacher["providerId"]})
    assert opened.status_code == 201, opened.text[:200]
    read = await api.get(f"/v1/threads/{opened.json()['threadId']}/messages", headers=await on_the_phone(teacher))
    assert read.json()["thread"]["players"] is None


async def test_dates_show_unread_per_date(api: httpx.AsyncClient) -> None:
    teacher, parent, offering_id, session_id = await _offering()
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering_id])
    [date_thread] = await db.db.query("SELECT id FROM conversations WHERE kind = 'offering' AND session_id = $1", [session_id])
    said = await api.post(f"/v1/threads/{date_thread['id']}/messages", headers=_new(await on_the_phone(teacher)), json={"body": "bring water"})
    assert said.status_code == 201, said.text[:200]
    listed = (await api.get("/v1/threads", headers=await on_the_phone(parent))).json()
    [series] = [t for t in listed["items"] if t["kind"] == "offering" and t["offeringId"] == offering_id and t["sessionId"] is None]
    dates = (await api.get(f"/v1/threads/{series['id']}/dates", headers=await on_the_phone(parent))).json()
    [mine] = [d for d in dates["dates"] if d["sessionId"] == session_id]
    assert mine["unread"] == 1 and mine["threadId"] == date_thread["id"]
    assert all(d["unread"] == 0 for d in dates["dates"] if d["sessionId"] != session_id)


async def test_hide_session_from_date_chat_sticks_on_series(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import session_thread

    teacher, _parent, offering_id, session_id = await _offering()
    phone = await on_the_phone(teacher)
    listed = (await api.get("/v1/threads", headers=phone)).json()
    [series] = [t for t in listed["items"] if t["kind"] == "offering" and t["offeringId"] == offering_id and t["sessionId"] is None]
    [session] = await db.db.query(
        'SELECT s.id, s.offering_id AS "offeringId", s.provider_id AS "providerId", o.title, o.audience, s.starts_at AS "startsAt", o.timezone'
        " FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1",
        [session_id],
    )
    date_thread = await session_thread(db.db, session)
    hid = await api.put(f"/v1/threads/{date_thread}/hidden-sessions/{session_id}", headers=_new(phone))
    assert hid.status_code == 204, hid.text[:200]
    dates = (await api.get(f"/v1/threads/{series['id']}/dates", headers=phone)).json()
    assert all(d["sessionId"] != session_id for d in dates["dates"])
    back = await api.delete(f"/v1/threads/{date_thread}/hidden-sessions/{session_id}", headers=_new(phone))
    assert back.status_code == 204, back.text[:200]
    dates = (await api.get(f"/v1/threads/{series['id']}/dates", headers=phone)).json()
    assert any(d["sessionId"] == session_id for d in dates["dates"])


async def test_legacy_date_keyed_hide_still_hides(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import session_thread

    teacher, _parent, offering_id, session_id = await _offering()
    phone = await on_the_phone(teacher)
    listed = (await api.get("/v1/threads", headers=phone)).json()
    [series] = [t for t in listed["items"] if t["kind"] == "offering" and t["offeringId"] == offering_id and t["sessionId"] is None]
    [session] = await db.db.query(
        'SELECT s.id, s.offering_id AS "offeringId", s.provider_id AS "providerId", o.title, o.audience, s.starts_at AS "startsAt", o.timezone'
        " FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1",
        [session_id],
    )
    date_thread = await session_thread(db.db, session)
    await db.db.query(
        "INSERT INTO chat_thread_removed_sessions (conversation_id, user_id, session_id) VALUES ($1, $2, $3)",
        [date_thread, teacher["userId"], session_id],
    )
    dates = (await api.get(f"/v1/threads/{series['id']}/dates", headers=phone)).json()
    assert all(d["sessionId"] != session_id for d in dates["dates"])
    back = await api.delete(f"/v1/threads/{date_thread}/hidden-sessions/{session_id}", headers=_new(phone))
    assert back.status_code == 204, back.text[:200]
    dates = (await api.get(f"/v1/threads/{series['id']}/dates", headers=phone)).json()
    assert any(d["sessionId"] == session_id for d in dates["dates"])


async def test_thread_view_carries_its_session(api: httpx.AsyncClient) -> None:
    teacher, _parent, offering_id, session_id = await _offering()
    listed = (await api.get("/v1/threads", headers=await on_the_phone(teacher))).json()
    [series] = [t for t in listed["items"] if t["kind"] == "offering" and t["offeringId"] == offering_id and t["sessionId"] is None]
    assert (await api.get(f"/v1/threads/{series['id']}/messages", headers=await on_the_phone(teacher))).json()["thread"]["sessionId"] is None
    [date_thread] = await db.db.query("SELECT id FROM conversations WHERE kind = 'offering' AND session_id = $1", [session_id])
    read = await api.get(f"/v1/threads/{date_thread['id']}/messages", headers=await on_the_phone(teacher))
    assert read.json()["thread"]["sessionId"] == session_id
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [session_id])
    reread = await api.get(f"/v1/threads/{date_thread['id']}/messages", headers=await on_the_phone(teacher))
    assert reread.json()["thread"]["sessionId"] == session_id
    stranger = await world.player("Stranger Session")
    refused = await api.get(f"/v1/threads/{date_thread['id']}/messages", headers=await on_the_phone(stranger))
    assert refused.status_code in (403, 404)
