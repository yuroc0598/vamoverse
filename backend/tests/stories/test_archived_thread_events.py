from datetime import timedelta

import httpx

from app.core import db as _db
from app.core.db import tx
from app.domains.chat.service import group_events
from app.domains.chat.service.threads import archive_past_session_chats
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as help


async def _coach(name: str = "Archive Coach") -> tuple[dict, dict]:
    teacher = await world.coach(name)
    await _db.db.query("UPDATE providers SET safety_status = 'verified', takes_cash = true WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def _aged_chat(api: httpx.AsyncClient) -> dict:
    teacher, coach = await _coach()
    lesson = await world.lesson(teacher, title="Doubles Clinic", capacity=4, priceCents=0, audience="adults", repeatWeekdays=[2, 4], chat="dates")
    session = await help.session_id(lesson["offering"]["id"])
    fan = await world.player("Archive Fan")
    await help.book(api, fan, session)
    tid = (await api.post("/v1/threads", headers=coach, json={"sessionId": session})).json()["threadId"]
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '15 days', ends_at = now() - interval '15 days' + interval '1 hour' WHERE id = $1", [session]
    )
    assert await archive_past_session_chats(_db.db) == 1
    return {"teacher": teacher, "coach": coach, "fan": fan, "thread": tid, "offering": lesson["offering"], "session": session}


async def test_search_hides_archived_date_but_direct_read_stays_past(api: httpx.AsyncClient) -> None:
    found = await _aged_chat(api)
    active = (await api.get("/v1/threads", headers=found["coach"])).json()["items"]
    assert found["thread"] not in [t["id"] for t in active]
    seen = await api.post("/v1/threads/search", headers=found["coach"], json={"q": "doubles"})
    assert seen.status_code == 200, seen.text[:300]
    assert found["thread"] not in [t["id"] for t in seen.json()["threads"]]
    assert any(t["kind"] == "offering" and t.get("sessionId") is None for t in seen.json()["threads"])
    fan_seen = await api.post("/v1/threads/search", headers=await on_the_phone(found["fan"]), json={"q": "doubles"})
    assert found["thread"] not in [t["id"] for t in fan_seen.json()["threads"]]
    assert any(t["kind"] == "offering" for t in fan_seen.json()["threads"])
    stranger = await world.player("Archive Stranger")
    strange = await api.post("/v1/threads/search", headers=await on_the_phone(stranger), json={"q": "doubles"})
    assert found["thread"] not in [t["id"] for t in strange.json()["threads"]]
    assert strange.json()["threads"] == []
    direct = await api.get(f"/v1/threads/{found['thread']}/messages", headers=found["coach"])
    assert direct.status_code == 200, direct.text[:200]
    assert direct.json()["thread"]["past"] is True


async def test_thread_events_count_labels_and_recaps_for_both_viewers(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach("Thread Coach")
    await _db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1", [teacher["providerId"]])
    family = await world.player("Thread Fan")
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(family), json={"code": code["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    lesson = await world.lesson(teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["cash"], audience="adults")
    session = await help.session_id(lesson["offering"]["id"])
    await help.shift(session, 2)
    tid = (await api.post("/v1/threads", headers=coach, json={"playerId": await help.player_id(family["userId"])})).json()["threadId"]
    booking = (await help.book(api, family, session, method="cash"))["booking"]
    seen = await api.get(f"/v1/threads/{tid}/events", headers=await on_the_phone(family))
    assert seen.status_code == 200, seen.text[:300]
    assert seen.json()["todayCount"] >= 1
    assert len(seen.json()["labels"]) == seen.json()["todayCount"]
    assert len(seen.json()["recap"]) == seen.json()["todayCount"]
    coach_seen = await api.get(f"/v1/threads/{tid}/events", headers=coach)
    assert coach_seen.json()["todayCount"] == seen.json()["todayCount"]
    stranger = await world.player("Stranger")

    assert refusal(await api.get(f"/v1/threads/{tid}/events", headers=await on_the_phone(stranger)))[0:2] == (404, "not_found")
    _ = booking


async def test_late_group_update_for_an_archived_session_posts_into_the_series_chat(api: httpx.AsyncClient) -> None:
    found = await _aged_chat(api)
    [row] = await _db.db.query(
        "SELECT o.title, u.display_name AS name, o.timezone, s.starts_at AS at FROM sessions s JOIN offerings o ON o.id = s.offering_id "
        "JOIN providers p ON p.id = o.provider_id JOIN users u ON u.id = p.user_id WHERE s.id = $1",
        [found["session"]],
    )
    session = {
        "id": found["session"],
        "offeringId": found["offering"]["id"],
        "title": row["title"],
        "providerName": row["name"],
        "timezone": row["timezone"],
        "startsAt": row["at"],
    }
    async with tx() as t:
        out = await group_events.post_group_lesson_moved(t, session, row["at"] - timedelta(hours=1))
    assert out == {"status": "posted", "audiences": ["coach", "others"]}
    [series] = await _db.db.query("SELECT id FROM conversations WHERE offering_id = $1 AND session_id IS NULL", [found["offering"]["id"]])
    assert len(await _db.db.query("SELECT id FROM messages WHERE conversation_id = $1", [series["id"]])) == 2
    assert await _db.db.query("SELECT id FROM messages WHERE conversation_id = $1", [found["thread"]]) == []


async def test_archived_chat_stays_readable_but_mute_on_send(api: httpx.AsyncClient) -> None:
    c = await _aged_chat(api)
    seen = await api.get(f"/v1/threads/{c['thread']}/messages", headers=await on_the_phone(c["fan"]))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["thread"]["past"] is True
    said = await api.post(f"/v1/threads/{c['thread']}/messages", headers=await on_the_phone(c["fan"]), json={"body": "Too late"})
    assert said.status_code == 403, said.text[:200]
    assert said.json()["error"]["message"] == "This chat is archived."
