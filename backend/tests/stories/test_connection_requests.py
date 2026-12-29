import re

import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, kids, player, series


async def findable(api: httpx.AsyncClient, name: str) -> tuple[dict, dict]:
    person, headers = await player(name)
    shown = await api.patch("/v1/me/account", headers=headers, json={"findVisibility": "everyone"})
    assert shown.status_code == 200, shown.text[:200]
    return person, headers


async def state_of(api: httpx.AsyncClient, headers: dict, name: str, user_id: str) -> str | None:
    found = await api.post("/v1/people/search", headers=headers, json={"query": name})
    assert found.status_code == 200, found.text[:200]
    hit = next((r for r in found.json()["results"] if r["userId"] == user_id), None)
    return hit["connection"] if hit else None


async def notes(user_id: str) -> list[dict]:
    return await db.db.query("SELECT kind, title, body, link FROM notifications WHERE user_id = $1 ORDER BY created_at", [user_id])


async def test_request_accept_and_message(api: httpx.AsyncClient, database: db.Db) -> None:
    (maya, maya_headers), (dana, dana_headers) = await findable(api, "Maya Lee"), await findable(api, "Dana Cruz")
    asked = await api.post(
        "/v1/connection-requests",
        headers=keyed(maya_headers),
        json={"userId": dana["userId"], "note": "Want to hit Saturday?"},
    )
    assert asked.status_code == 201, asked.text[:300]
    request_id = asked.json()["requestId"]
    assert asked.json()["state"] == "sent"
    (note,) = await notes(dana["userId"])
    assert note["kind"] == "connection.request"
    assert note["title"] == "Maya Lee wants to connect"
    assert note["body"] == "Want to hit Saturday?"
    incoming = await api.get("/v1/connection-requests", headers=dana_headers)
    assert incoming.json()["incoming"][0]["requestId"] == request_id
    assert incoming.json()["incoming"][0]["note"] == "Want to hit Saturday?"
    assert incoming.json()["incoming"][0]["person"]["userId"] == maya["userId"]
    assert incoming.json()["outgoing"] == []
    outgoing = await api.get("/v1/connection-requests", headers=maya_headers)
    assert outgoing.json()["incoming"] == []
    assert outgoing.json()["outgoing"][0]["requestId"] == request_id
    assert [await state_of(api, maya_headers, "Dana Cruz", dana["userId"]), await state_of(api, dana_headers, "Maya Lee", maya["userId"])] == [
        "sent",
        "received",
    ]
    missing = await api.post("/v1/threads", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert missing.status_code == 201, missing.text[:200]
    early_thread = missing.json()["threadId"]
    accepted = await api.post(f"/v1/connection-requests/{request_id}/accept", headers=keyed(dana_headers))
    assert accepted.status_code == 201, accepted.text[:300]
    thread_id = accepted.json()["threadId"]
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=maya_headers)
    first_message = read.json()["messages"][-1]
    assert first_message["body"] == "Maya and Dana are connected"
    assert first_message["system"] == {"kind": "connected"}
    assert [await state_of(api, maya_headers, "Dana Cruz", dana["userId"]), await state_of(api, dana_headers, "Maya Lee", maya["userId"])] == [
        "connected",
        "connected",
    ]
    reopen = await api.post("/v1/threads", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert reopen.json()["threadId"] == thread_id
    assert reopen.json()["threadId"] == early_thread
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=keyed(maya_headers), json={"body": "See you at court 3"})
    assert sent.status_code == 201, sent.text[:200]
    mine = await api.get("/v1/connection-requests", headers=maya_headers)
    assert mine.json()["outgoing"] == [] and mine.json()["incoming"] == []
    assert mine.json()["past"][0]["status"] == "accepted"
    assert mine.json()["past"][0]["direction"] == "outgoing"
    repeat = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert repeat.status_code == 409, repeat.text[:200]
    assert repeat.json()["error"]["details"]["reason"] == "connected"


async def test_decline_is_silent_and_reaskable_after_30_days(api: httpx.AsyncClient, database: db.Db) -> None:
    (maya, maya_headers), (dana, dana_headers) = await findable(api, "Maya"), await findable(api, "Dana")
    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    request_id = asked.json()["requestId"]
    declined = await api.post(f"/v1/connection-requests/{request_id}/decline", headers=keyed(dana_headers))
    assert declined.status_code == 204, declined.text[:200]
    assert await notes(maya["userId"]) == []
    assert (await api.get("/v1/connection-requests", headers=maya_headers)).json()["outgoing"][0]["requestId"] == request_id
    assert await state_of(api, maya_headers, "Dana", dana["userId"]) == "sent"
    assert await state_of(api, dana_headers, "Maya", maya["userId"]) == "received"
    again = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert again.json()["requestId"] == request_id
    assert len(await notes(dana["userId"])) == 1
    await db.db.query("UPDATE connection_requests SET created_at = now() - interval '31 days' WHERE id = $1", [request_id])
    assert (await api.get("/v1/connection-requests", headers=maya_headers)).json()["outgoing"] == []
    fresh = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert fresh.json()["requestId"] != request_id
    gone = await api.post(f"/v1/connection-requests/{request_id}/accept", headers=keyed(dana_headers))
    assert gone.status_code == 404, gone.text[:200]


async def test_unanswered_request_lapses_after_30_days(api: httpx.AsyncClient, database: db.Db) -> None:
    (maya, maya_headers), (dana, dana_headers) = await findable(api, "Maya"), await findable(api, "Dana")
    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    request_id = asked.json()["requestId"]
    await db.db.query("UPDATE connection_requests SET created_at = now() - interval '29 days' WHERE id = $1", [request_id])
    assert [await state_of(api, maya_headers, "Dana", dana["userId"]), await state_of(api, dana_headers, "Maya", maya["userId"])] == [
        "sent",
        "received",
    ]
    await db.db.query("UPDATE connection_requests SET created_at = now() - interval '31 days' WHERE id = $1", [request_id])
    assert (await api.get("/v1/connection-requests", headers=maya_headers)).json() == {"incoming": [], "outgoing": [], "past": []}
    assert (await api.get("/v1/connection-requests", headers=dana_headers)).json() == {"incoming": [], "outgoing": [], "past": []}
    assert [await state_of(api, maya_headers, "Dana", dana["userId"]), await state_of(api, dana_headers, "Maya", maya["userId"])] == ["sent", "received"]
    gone = await api.post(f"/v1/connection-requests/{request_id}/accept", headers=keyed(dana_headers))
    assert gone.status_code == 404, gone.text[:200]
    fresh = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert fresh.json()["requestId"] != request_id
    rows = await db.db.query("SELECT status FROM connection_requests WHERE id = $1", [request_id])
    assert rows == [{"status": "expired"}]
    ok = await api.post(f"/v1/connection-requests/{fresh.json()['requestId']}/accept", headers=keyed(dana_headers))
    assert ok.status_code == 201, ok.text[:200]


async def test_one_request_per_pair_they_asked_first_and_no_self_request(api: httpx.AsyncClient, database: db.Db) -> None:
    (maya, maya_headers), (dana, dana_headers) = await findable(api, "Maya"), await findable(api, "Dana")
    first = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    repeat = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"], "note": "again"})
    assert repeat.json() == first.json()
    theirs = await api.post("/v1/connection-requests", headers=keyed(dana_headers), json={"userId": maya["userId"]})
    assert theirs.status_code == 409, theirs.text[:200]
    assert theirs.json()["error"]["details"]["reason"] == "they_asked"
    myself = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": maya["userId"]})
    assert myself.status_code == 400, myself.text[:200]
    assert myself.json()["error"]["code"] == "bad_request"
    own = await api.post(f"/v1/connection-requests/{first.json()['requestId']}/accept", headers=keyed(maya_headers))
    assert own.status_code == 404, own.text[:200]


async def test_blocked_people_cannot_be_reached_hidden_can(api: httpx.AsyncClient, database: db.Db) -> None:
    (maya, maya_headers), (dana, dana_headers), (sam, sam_headers) = (
        await findable(api, "Maya"),
        await findable(api, "Dana"),
        await findable(api, "Sam"),
    )
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dana["userId"], maya["userId"]])
    assert (await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})).status_code == 404
    assert (await api.post("/v1/connection-requests", headers=keyed(dana_headers), json={"userId": maya["userId"]})).status_code == 404
    first_id = None
    for visibility in ("connections", "none"):
        hidden = await api.patch("/v1/me/account", headers=sam_headers, json={"findVisibility": visibility})
        assert hidden.status_code == 200, hidden.text[:200]
        asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": sam["userId"]})
        assert asked.status_code == 201, asked.text[:300]
        assert asked.json()["state"] == "sent"
        if first_id is None:
            first_id = asked.json()["requestId"]
        else:
            assert asked.json()["requestId"] == first_id
    teacher, _ = await coach("Alex Rivera")
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], maya["userId"]])
    assert (await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": teacher["userId"]})).status_code == 404
    assert await db.db.query("SELECT from_user_id AS sender, to_user_id AS recipient, status FROM connection_requests") == [
        {"sender": maya["userId"], "recipient": sam["userId"], "status": "pending"}
    ]


async def test_report_and_block_from_a_request_declines_and_blocks_both_ways(api: httpx.AsyncClient, database: db.Db) -> None:
    (maya, maya_headers), (dana, dana_headers), (sam, sam_headers) = (
        await findable(api, "Maya"),
        await findable(api, "Dana"),
        await findable(api, "Sam"),
    )
    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"], "note": "buy now"})
    request_id = asked.json()["requestId"]
    reported = await api.post(f"/v1/connection-requests/{request_id}/report", headers=keyed(dana_headers), json={"reason": "Selling"})
    assert reported.status_code == 204, reported.text[:200]
    assert await db.db.query("SELECT reporter_user_id, reported_user_id, reason, conversation_id FROM message_reports") == [
        {"reporter_user_id": dana["userId"], "reported_user_id": maya["userId"], "reason": "Selling", "conversation_id": None}
    ]
    dana_list = await api.get("/v1/connection-requests", headers=dana_headers)
    assert dana_list.json()["incoming"] == [] and dana_list.json()["outgoing"] == []
    (entry,) = dana_list.json()["past"]
    assert entry["requestId"] == request_id and entry["note"] == "buy now"
    assert entry["status"] == "declined" and entry["direction"] == "incoming"
    assert entry["person"]["userId"] == maya["userId"]
    assert await state_of(api, dana_headers, "Maya", maya["userId"]) is None
    assert await state_of(api, maya_headers, "Dana", dana["userId"]) is None
    assert (await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})).status_code == 404
    second = await api.post("/v1/connection-requests", headers=keyed(sam_headers), json={"userId": dana["userId"]})
    blocked = await api.post(f"/v1/connection-requests/{second.json()['requestId']}/block", headers=keyed(dana_headers))
    assert blocked.status_code == 204, blocked.text[:200]
    rows = await db.db.query("SELECT status FROM connection_requests WHERE id = $1", [second.json()["requestId"]])
    assert rows == [{"status": "declined"}]
    assert await db.db.query("SELECT 1 FROM connections WHERE user_a = LEAST($1, $2) AND user_b = GREATEST($1, $2)", [sam["userId"], dana["userId"]]) == []


async def test_request_needs_verified_phone_and_allows_20_a_day(api: httpx.AsyncClient, database: db.Db) -> None:
    newbie, newbie_headers = await player("New")
    await db.db.query("UPDATE users SET phone_verified_at = NULL WHERE id = $1", [newbie["userId"]])
    dana, _ = await findable(api, "Dana")
    refused = await api.post("/v1/connection-requests", headers=keyed(newbie_headers), json={"userId": dana["userId"]})
    assert refused.status_code == 403, refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "phone_not_verified"
    _, maya_headers = await findable(api, "Maya")
    others = []
    for i in range(21):
        person, _ = await findable(api, f"Person {i}")
        others.append(person)
    for person in others[:20]:
        sent = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": person["userId"]})
        assert sent.status_code == 201, sent.text[:200]
    limited = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": others[20]["userId"]})
    assert limited.status_code == 429, limited.text[:200]


async def _invite_code(api: httpx.AsyncClient, coach_headers: dict) -> str:

    page = (await api.get("/v1/coach/invite-page", headers=coach_headers)).json()["inviteUrl"]
    return re.search(r"invite=([0-9a-f]+)", page).group(1)


async def test_booking_and_invite_link_connect(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    session = await series(teacher, kind="group", capacity=4)
    maya, maya_headers = await findable(api, "Maya")
    await book(api, maya, session)
    rows = await db.db.query(
        "SELECT 1 FROM connections WHERE user_a = LEAST($1, $2) AND user_b = GREATEST($1, $2)",
        [maya["userId"], teacher["userId"]],
    )
    assert rows != []
    threads = await api.get("/v1/threads", headers=maya_headers)
    [direct] = [t for t in threads.json()["items"] if t["kind"] == "direct"]
    assert direct["title"] == "Alex Rivera"
    assert direct["lastMessage"].startswith("Your spot in Clinic with Alex is booked for ")
    started = await api.post("/v1/threads", headers=keyed(maya_headers), json={"providerId": teacher["providerId"]})
    assert started.status_code == 201, started.text[:200]
    dave, dave_headers = await findable(api, "Dave")
    (leo,) = await kids(dave, ("Leo",))
    joined = await api.post("/v1/me/coaches", headers=keyed(dave_headers), json={"code": await _invite_code(api, teacher_headers), "playerId": leo["id"]})
    assert joined.status_code == 201, joined.text[:300]
    sources = await db.db.query(
        "SELECT source FROM connections WHERE user_a = LEAST($1, $2) AND user_b = GREATEST($1, $2)",
        [dave["userId"], teacher["userId"]],
    )
    assert sources == [{"source": "invite"}]
    assert await state_of(api, teacher_headers, "Dave", dave["userId"]) == "connected"
    contacts = await api.get("/v1/threads/contacts", headers=teacher_headers)
    assert [s["label"] for s in contacts.json()["students"]] == ["Dave · Leo", "Maya"]


async def test_pending_request_accepted_on_connect_and_listed_in_contacts(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    session = await series(teacher, kind="group", capacity=4)
    maya, maya_headers = await findable(api, "Maya")
    dana, dana_headers = await findable(api, "Dana")
    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": teacher["userId"]})
    request_id = asked.json()["requestId"]
    await book(api, maya, session)
    rows = await db.db.query("SELECT status FROM connection_requests WHERE id = $1", [request_id])
    assert rows == [{"status": "accepted"}]
    second = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    ok = await api.post(f"/v1/connection-requests/{second.json()['requestId']}/accept", headers=keyed(dana_headers))
    assert ok.status_code == 201, ok.text[:200]
    contacts = await api.get("/v1/threads/contacts", headers=maya_headers)
    (other,) = contacts.json()["others"]
    assert other["label"] == "Dana" and other["username"] == dana["username"] and other["target"] == {"userId": dana["userId"]}
    assert other["roleLabel"] == "Player" and other["junior"] is False
    hidden = await api.patch("/v1/me/account", headers=dana_headers, json={"findVisibility": "none"})
    assert hidden.status_code == 200, hidden.text[:200]
    repeat = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert repeat.status_code == 409, repeat.text[:200]
    assert repeat.json()["error"]["details"]["reason"] == "connected"
    contacts_again = await api.get("/v1/threads/contacts", headers=maya_headers)
    assert contacts_again.json()["others"][0]["label"] == "Dana"


async def test_group_member_sees_private_reply_to_coach(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    offering = await series(teacher, kind="group", capacity=4)
    [row] = await db.db.query("SELECT offering_id FROM sessions WHERE id = $1", [offering])
    maya, maya_headers = await findable(api, "Maya")
    await book(api, maya, offering)
    started = await api.post("/v1/threads", headers=keyed(teacher_headers), json={"offeringId": row["offering_id"]})
    assert started.status_code == 201, started.text[:300]
    thread_id = started.json()["threadId"]
    mode = await api.put(f"/v1/threads/{thread_id}/mode", headers=keyed(teacher_headers), json={"mode": "announcement"})
    assert mode.status_code == 200, mode.text[:200]
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=maya_headers)
    assert read.json()["thread"]["replyPrivately"] == {
        "providerId": teacher["providerId"],
        "connected": True,
        "coach": "Alex Rivera",
    }


async def test_request_to_unknown_user_is_not_found(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await player("Requesting Rita")
    missing = await api.post("/v1/connection-requests", headers=keyed(headers), json={"userId": "usr_" + "0" * 32})
    assert missing.status_code == 404, missing.text[:200]


async def test_accept_twice_fails_the_second_time(api: httpx.AsyncClient, database: db.Db) -> None:
    (maya, maya_headers), (dana, dana_headers) = await findable(api, "Maya Twice"), await findable(api, "Dana Twice")
    sent = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    request_id = sent.json()["requestId"]
    accepted = await api.post(f"/v1/connection-requests/{request_id}/accept", headers=keyed(dana_headers), json={})
    assert accepted.status_code == 201, accepted.text[:300]
    again = await api.post(f"/v1/connection-requests/{request_id}/accept", headers=keyed(dana_headers), json={})
    assert again.status_code == 404, again.text[:200]
    assert dana["userId"] is not None and maya["userId"] is not None


async def test_accept_after_block_is_not_found(api: httpx.AsyncClient, database: db.Db) -> None:
    (maya, maya_headers), (dana, dana_headers) = await findable(api, "Maya Block"), await findable(api, "Dana Block")
    sent = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    request_id = sent.json()["requestId"]
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dana["userId"], maya["userId"]])
    gone = await api.post(f"/v1/connection-requests/{request_id}/accept", headers=keyed(dana_headers), json={})
    assert gone.status_code == 404, gone.text[:200]
