from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _class_chat(api: httpx.AsyncClient):
    teacher = await world.coach("Coach List")
    made = await world.lesson(teacher, repeat_weekdays=[2], end_date=world.in_days(30))
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [made["offering"]["id"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    family = await world.player("Pam List")
    await world.booked(family, session["id"])
    phone = await on_the_phone(family)
    opened = await api.post(THREADS, headers=_new(phone), json={"sessionId": session["id"]})
    assert opened.status_code == 201, opened.text[:200]
    said = await api.post(f"{THREADS}/{opened.json()['threadId']}/messages", headers=_new(phone), json={"body": "see you"})
    assert said.status_code == 201, said.text[:200]
    return teacher, family, made["offering"]["id"], session["id"], opened.json()["threadId"]


async def _listed(api: httpx.AsyncClient, me: dict[str, str]) -> list[dict]:
    listed = await api.get(THREADS, headers=me)
    assert listed.status_code == 200, listed.text[:200]
    return listed.json()["items"]


async def test_archived_date_leaves_list_and_unread(api: httpx.AsyncClient) -> None:
    teacher, _family, offering_id, session_id, thread_id = await _class_chat(api)
    coach = await on_the_phone(teacher)
    rows = [t for t in await _listed(api, coach) if t["offeringId"] == offering_id]
    assert [(t["sessionId"], t["unread"]) for t in rows] == [(None, 1)]
    assert thread_id not in [t["id"] for t in rows]
    await db.db.query("UPDATE offerings SET archive_after_weeks = 0 WHERE id = $1", [offering_id])
    await db.db.query("UPDATE sessions SET starts_at = now() - make_interval(days => 2) WHERE id = $1", [session_id])
    rows = [t for t in await _listed(api, coach) if t["offeringId"] == offering_id]
    assert [(t["sessionId"], t["unread"]) for t in rows] == [(None, 0)]
    found = await api.post(f"{THREADS}/search", headers=coach, json={"q": "Clinic"})
    assert found.status_code == 200, found.text[:200]
    [row] = [t for t in found.json()["threads"] if t["offeringId"] == offering_id]
    assert (row["sessionId"], row["unread"]) == (None, 0)


async def test_hidden_session_and_day_leave_list(api: httpx.AsyncClient) -> None:
    _teacher, _family, _offering_id, _session_id, _thread_id = await _class_chat(api)
    t2, _family2, o2, s2, th2 = await _class_chat(api)
    coach2 = await on_the_phone(t2)

    async def _row():
        rows = [t for t in await _listed(api, coach2) if t["offeringId"] == o2]
        assert [(t["sessionId"], t["unread"]) for t in rows] == [(None, 1)]
        return rows[0]

    assert (await _row())["id"] != th2
    hid = await api.put(f"{THREADS}/{th2}/hidden-sessions/{s2}", headers=coach2)
    assert hid.status_code == 204, hid.text[:200]
    rows = [t for t in await _listed(api, coach2) if t["offeringId"] == o2]
    assert [(t["sessionId"], t["unread"]) for t in rows] == [(None, 0)]
    back = await api.delete(f"{THREADS}/{th2}/hidden-sessions/{s2}", headers=coach2)
    assert back.status_code == 204, back.text[:200]
    assert (await _row())["unread"] == 1
    [day] = await db.db.query(
        "SELECT ((s.starts_at AT TIME ZONE o.timezone)::date)::text AS day FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [s2]
    )
    hid_day = await api.put(f"{THREADS}/{th2}/hidden-dates/{day['day']}", headers=coach2)
    assert hid_day.status_code == 204, hid_day.text[:200]
    rows = [t for t in await _listed(api, coach2) if t["offeringId"] == o2]
    assert [(t["sessionId"], t["unread"]) for t in rows] == [(None, 0)]


async def test_sender_hides_unreplied_broadcast_copy(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Cast")
    family = await world.player("Pam Cast")
    coach, phone = await on_the_phone(teacher), await on_the_phone(family)
    opened = await api.post(THREADS, headers=_new(coach), json={"userId": family["userId"]})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    said = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(coach), json={"body": "hello all"})
    assert said.status_code == 201, said.text[:200]
    await db.db.query(
        "INSERT INTO coach_broadcasts (id, provider_id, sender_user_id, body, mode, thread_id) VALUES ($1, $2, $3, $4, 'private', NULL)",
        ["bca_3", teacher["providerId"], teacher["userId"], "hello all"],
    )
    await db.db.query(
        "INSERT INTO coach_broadcast_deliveries (broadcast_id, user_id, thread_id, message_id, state) VALUES ($1, $2, $3, $4, 'sent')",
        ["bca_3", family["userId"], thread_id, said.json()["id"]],
    )
    assert thread_id not in [t["id"] for t in await _listed(api, coach)]
    assert thread_id in [t["id"] for t in await _listed(api, phone)]
    reply = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(phone), json={"body": "thanks"})
    assert reply.status_code == 201, reply.text[:200]
    assert thread_id in [t["id"] for t in await _listed(api, coach)]
