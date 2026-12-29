from datetime import datetime

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", repeatWeekdays=[3], endDate=world.in_days(30))
    session_id = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]]))[0]["id"]
    await world.booked(maya, session_id)
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    assert opened.status_code in (200, 201), opened.text[:200]
    return {"coach": coach, "maya": maya, "thread_id": opened.json()["threadId"]}


async def _send(api: httpx.AsyncClient, viewer: dict, thread_id: str, body: str) -> str:
    made = await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(viewer), json={"body": body})
    assert made.status_code == 201, made.text[:200]
    return made.json()["id"]


async def _message_at(message_id: str) -> dict:
    [row] = await db.db.query("SELECT created_at AS t FROM messages WHERE id = $1", [message_id])
    return row


def _ms(value: object) -> int:

    at = value if isinstance(value, datetime) else datetime.fromisoformat(str(value))
    return int(at.replace(microsecond=(at.microsecond // 1000) * 1000).timestamp() * 1000)


async def test_announce_copies_message_time_to_announcement_and_pin(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    made = await api.post(f"/v1/threads/{w['thread_id']}/announcements", headers=await on_the_phone(w["coach"]), json={"body": "Bring a water bottle."})
    assert made.status_code in (200, 201), made.text[:200]
    body = made.json()
    message = await _message_at(body["messageId"])
    [announcement] = await db.db.query("SELECT created_at AS t FROM chat_group_announcements WHERE id = $1", [body["announcementId"]])
    [pin] = await db.db.query("SELECT origin_at AS t FROM chat_group_pins WHERE id = $1", [body["pinId"]])
    assert announcement["t"] == message["t"] and pin["t"] == message["t"]
    assert [(p["kind"], p["text"]) for p in body["pins"]["items"]] == [("announcement", "Bring a water bottle.")]


async def test_pin_copies_time_and_second_pin_changes_nothing(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    theirs = await _send(api, w["maya"], w["thread_id"], "See you at six.")
    mine = await _send(api, w["coach"], w["thread_id"], "Courts 3 and 4 today.")
    first = await api.post(f"/v1/threads/{w['thread_id']}/pinned-messages", headers=await on_the_phone(w["coach"]), json={"messageId": theirs})
    assert first.json()["unchanged"] is False and first.json()["announcementId"] is None
    second = await api.post(f"/v1/threads/{w['thread_id']}/pinned-messages", headers=await on_the_phone(w["coach"]), json={"messageId": mine})
    for pin_id, message_id in ((first.json()["pinId"], theirs), (second.json()["pinId"], mine)):
        message = await _message_at(message_id)
        [pin] = await db.db.query("SELECT origin_at AS t FROM chat_group_pins WHERE id = $1", [pin_id])
        assert pin["t"] == message["t"]
    assert [p["text"] for p in second.json()["pins"]["items"]] == ["Courts 3 and 4 today.", "See you at six."]
    again = await api.post(f"/v1/threads/{w['thread_id']}/pinned-messages", headers=await on_the_phone(w["coach"]), json={"messageId": theirs})
    assert (again.json()["unchanged"], again.json()["pinId"]) == (True, first.json()["pinId"])
    assert (await db.db.query("SELECT count(*)::int AS n FROM chat_group_pins WHERE conversation_id = $1", [w["thread_id"]]))[0]["n"] == 2


async def test_repin_after_unpin_keeps_announcement_link(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    made = await api.post(f"/v1/threads/{w['thread_id']}/announcements", headers=await on_the_phone(w["coach"]), json={"body": "Practice moves to court 2."})
    body = made.json()
    gone = await api.request("DELETE", f"/v1/threads/{w['thread_id']}/pinned-messages/{body['pinId']}", headers=await on_the_phone(w["coach"]))
    assert gone.json()["pins"]["items"] == []
    again = await api.request("DELETE", f"/v1/threads/{w['thread_id']}/pinned-messages/{body['pinId']}", headers=await on_the_phone(w["coach"]))
    assert again.json()["unchanged"] is True
    back = await api.post(f"/v1/threads/{w['thread_id']}/pinned-messages", headers=await on_the_phone(w["coach"]), json={"messageId": body["messageId"]})
    assert (back.json()["unchanged"], back.json()["announcementId"], back.json()["messageId"]) == (False, body["announcementId"], body["messageId"])
    message = await _message_at(body["messageId"])
    [pin] = await db.db.query("SELECT origin_at AS t FROM chat_group_pins WHERE id = $1", [back.json()["pinId"]])
    assert pin["t"] == message["t"]
    assert [(p["kind"], p["text"]) for p in back.json()["pins"]["items"]] == [("announcement", "Practice moves to court 2.")]
    repeat = await api.post(f"/v1/threads/{w['thread_id']}/pinned-messages", headers=await on_the_phone(w["coach"]), json={"messageId": body["messageId"]})
    assert (repeat.json()["unchanged"], repeat.json()["pinId"]) == (True, back.json()["pinId"])


async def test_read_paths_report_the_same_instant(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    made = await api.post(f"/v1/threads/{w['thread_id']}/announcements", headers=await on_the_phone(w["coach"]), json={"body": "Bring a racquet."})
    ordinary = await _send(api, w["maya"], w["thread_id"], "Count me in.")
    pinned = await api.post(f"/v1/threads/{w['thread_id']}/pinned-messages", headers=await on_the_phone(w["coach"]), json={"messageId": ordinary})
    ann_ms = _ms((await _message_at(made.json()["messageId"]))["t"])
    ord_ms = _ms((await _message_at(ordinary))["t"])
    for viewer in (w["coach"], w["maya"]):
        details = await api.get(f"/v1/threads/{w['thread_id']}/details", headers=await on_the_phone(viewer))
        assert [(a["text"], _ms(a["sentAt"])) for a in details.json()["announcements"]["items"]] == [("Bring a racquet.", ann_ms)]
        by_id = {p["id"]: _ms(p["sentAt"]) for p in details.json()["pins"]["items"]}
        assert (by_id[made.json()["pinId"]], by_id[pinned.json()["pinId"]]) == (ann_ms, ord_ms)
        pages = await api.get(f"/v1/threads/{w['thread_id']}/records", headers=await on_the_phone(viewer), params={"which": "pins"})
        assert sorted((p["id"], _ms(p["sentAt"])) for p in pages.json()["items"]) == sorted([(made.json()["pinId"], ann_ms), (pinned.json()["pinId"], ord_ms)])
        around = await api.get(f"/v1/threads/{w['thread_id']}/search-hits/{made.json()['messageId']}", headers=await on_the_phone(viewer))
        assert around.json()["anchorId"] == made.json()["messageId"]
        assert any(m["id"] == made.json()["messageId"] for m in around.json()["messages"])


async def test_pin_refuses_foreign_message_and_writes_nothing(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    other = await _world(api)
    foreign = await _send(api, other["coach"], other["thread_id"], "Elsewhere.")
    denied = await api.post(f"/v1/threads/{w['thread_id']}/pinned-messages", headers=await on_the_phone(w["coach"]), json={"messageId": foreign})
    assert refusal(denied)[0] in (400, 404)
    assert (await db.db.query("SELECT count(*)::int AS n FROM chat_group_pins WHERE conversation_id = $1", [w["thread_id"]]))[0]["n"] == 0
