import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, kids, player
from tests.stories.test_find_search import invite_code, make_camp


async def family_world(api: httpx.AsyncClient) -> dict:
    teacher, teacher_headers = await coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    code = await invite_code(api, teacher_headers)
    dave, dave_headers = await player("Dave Chen")
    (mia, leo) = await kids(dave, ("Mia", "Leo"), tier="green_ball")
    for who_headers, player_id in ((dave_headers, mia["id"]), (dave_headers, leo["id"])):
        joined = await api.post("/v1/me/coaches", headers=keyed(who_headers), json={"code": code, "playerId": player_id})
        assert joined.status_code == 201, joined.text[:300]
    maya, maya_headers = await player("Maya Lopez")
    joined = await api.post("/v1/me/coaches", headers=keyed(maya_headers), json={"code": code, "playerId": maya["playerId"]})
    assert joined.status_code == 201, joined.text[:300]
    return {
        "teacher": teacher,
        "teacher_headers": teacher_headers,
        "dave": dave,
        "dave_headers": dave_headers,
        "mia": mia,
        "leo": leo,
        "maya": maya,
        "maya_headers": maya_headers,
    }


async def threads_of(api: httpx.AsyncClient, headers: dict) -> list:
    listed = await api.get("/v1/threads", headers=headers)
    assert listed.status_code == 200, listed.text[:200]
    return listed.json()["items"]


async def test_student_page_rating_history_notes_book_remove(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await family_world(api)
    group = await world.lesson(w["teacher"], title="Clinic", capacity=4)
    offering_id = group["offering"]["id"]
    [past] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    made = await book(api, w["maya"], past["id"])
    await db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '1 hour' WHERE id = $1", [past["id"]]
    )
    await db.db.query("UPDATE bookings SET status = 'attended' WHERE id = $1", [made["bookingId"] if "bookingId" in made else made["booking"]["id"]])
    drills = await world.lesson(w["teacher"], title="Drills", capacity=4, startTime="08:00")
    [coming] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [drills["offering"]["id"]])
    await book(api, w["maya"], coming["id"])
    notes = await api.patch(f"/v1/coach/clients/{w['maya']['playerId']}", headers=w["teacher_headers"], json={"note": "Works on her backhand"})
    assert notes.status_code == 204, notes.text[:200]
    page = await api.get(f"/v1/coach/players/{w['maya']['playerId']}", headers=w["teacher_headers"])
    assert page.status_code == 200, page.text[:300]
    body = page.json()
    assert body["playerName"] == "Maya Lopez"
    assert [(f["playerId"], f["name"]) for f in body["family"]] == [(w["maya"]["playerId"], "Maya Lopez")]
    assert body["paid"] == {"notPaidCents": 0, "text": "All paid"}
    assert body["rating"] == "Intermediate"
    assert body["notes"] == "Works on her backhand"
    assert body["bookFor"] == {"playerId": w["maya"]["playerId"]}
    assert body["threadTarget"] == {"playerId": w["maya"]["playerId"]}
    assert body["comingUp"]["title"] == "Coming up"
    assert [(r["title"], r["sessionId"], r["statusText"]) for r in body["comingUp"]["rows"]] == [("Drills", coming["id"], "Booked")]
    assert body["history"]["title"] == "History"
    assert [(r["sessionId"], r["title"], r["came"], r["text"]) for r in body["history"]["rows"]] == [(past["id"], "Clinic", True, "Came")]
    assert (
        body["removeConfirm"]
        == "Maya Lopez won’t show in your chats and groups. You can still message about lessons already booked. Maya Lopez comes back if they book again."
    )
    assert "notPaid" not in body
    assert body["progress"]["title"] == "Progress" and body["progress"]["canSetLevel"] is True
    assert [a["label"] for a in body["progress"]["axes"]] == ["Forehand", "Backhand", "Serve", "Return", "Volley", "Footwork", "Strategy", "Mental"]
    stranger, _ = await player("Stranger")
    assert (await api.get(f"/v1/coach/players/{stranger['playerId']}", headers=w["teacher_headers"])).status_code == 404


async def test_invite_page_link_and_pending(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    imported = await api.post("/v1/coach/client-invites", headers=keyed(teacher_headers), json={"contacts": [{"name": "Sam Lee", "phone": "(415) 555-0199"}]})
    assert imported.status_code in (200, 201), imported.text[:300]
    page = await api.get("/v1/coach/invite-page", headers=teacher_headers)
    assert page.json()["inviteUrl"] == f"http://localhost:3000/p/alex-rivera?invite={await invite_code(api, teacher_headers)}"
    assert [p["name"] for p in page.json()["pending"]] == ["Sam Lee"]


async def test_coach_group_create_rename_add_remove_delete(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await family_world(api)
    created = await api.post("/v1/coach/groups", headers=keyed(w["teacher_headers"]), json={"name": "Drill crew", "playerIds": [w["maya"]["playerId"]]})
    assert created.status_code == 201, created.text[:300]
    group_id, thread_id = created.json()["groupId"], created.json()["threadId"]
    [mine] = [t for t in await threads_of(api, w["maya_headers"]) if t["id"] == thread_id]
    assert mine["kind"] == "group" and mine["mode"] == "chat" and mine["title"] == "Drill crew" and mine["past"] is False
    renamed = await api.patch(f"/v1/coach/groups/{group_id}", headers=w["teacher_headers"], json={"name": "Saturday drill crew"})
    assert renamed.status_code == 204, renamed.text[:200]
    added = await api.post(f"/v1/coach/groups/{group_id}/members", headers=keyed(w["teacher_headers"]), json={"playerIds": [w["mia"]["id"], w["leo"]["id"]]})
    assert added.status_code == 204, added.text[:200]
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=keyed(w["teacher_headers"]), json={"body": "Courts 3 and 4"})
    assert sent.status_code == 201, sent.text[:200]
    [dave_view] = [t for t in await threads_of(api, w["dave_headers"]) if t["id"] == thread_id]
    assert dave_view["title"] == "Saturday drill crew" and dave_view["unread"] == 1
    left = await api.post(f"/v1/threads/{thread_id}/leave", headers=keyed(w["maya_headers"]))
    assert left.status_code == 204, left.text[:200]
    assert [t for t in await threads_of(api, w["maya_headers"]) if t["id"] == thread_id] == []
    added = await api.post(f"/v1/coach/groups/{group_id}/members", headers=keyed(w["teacher_headers"]), json={"playerIds": [w["maya"]["playerId"]]})
    assert added.status_code == 204, added.text[:200]
    assert [t for t in await threads_of(api, w["maya_headers"]) if t["id"] == thread_id] != []
    removed = await api.post(
        f"/v1/coach/groups/{group_id}/members/remove", headers=keyed(w["teacher_headers"]), json={"playerIds": [w["mia"]["id"], w["leo"]["id"]]}
    )
    assert removed.status_code == 204, removed.text[:200]
    gone = await api.get(f"/v1/threads/{thread_id}/messages", headers=w["dave_headers"])
    assert gone.status_code == 404, gone.text[:200]
    deleted = await api.delete(f"/v1/coach/groups/{group_id}", headers=w["teacher_headers"])
    assert deleted.status_code == 204, deleted.text[:200]
    assert await db.db.query("SELECT 1 FROM conversations WHERE id = $1", [thread_id]) == []
    rename_gone = await api.patch(f"/v1/coach/groups/{group_id}", headers=w["teacher_headers"], json={"name": "x"})
    assert rename_gone.status_code == 404, rename_gone.text[:200]


async def test_coach_group_only_own_active_students(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await family_world(api)
    stranger, _ = await player("Stranger")
    refused = await api.post("/v1/coach/groups", headers=keyed(w["teacher_headers"]), json={"name": "X", "playerIds": [stranger["playerId"]]})
    assert refused.status_code == 404, refused.text[:200]


async def test_invites_count_per_player_skip_signed_up(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await family_world(api)
    camp_id = await make_camp(api, w["teacher_headers"], "Winter Junior Camp", "all", 10)
    sent = await api.post(
        "/v1/coach/invites",
        headers=keyed(w["teacher_headers"]),
        json={"playerIds": [w["mia"]["id"], w["leo"]["id"], w["maya"]["playerId"]], "eventId": camp_id},
    )
    assert sent.status_code == 201, sent.text[:300]
    assert sent.json()["sent"] == 3 and sent.json()["skipped"] == []
    dave_phone = await on_the_phone(w["dave"])
    [direct] = [t for t in await threads_of(api, dave_phone) if t["kind"] == "direct"]
    bodies = [m["body"] for m in (await api.get(f"/v1/threads/{direct['id']}/messages", headers=dave_phone)).json()["messages"]]
    assert "Alex invited you to Winter Junior Camp for Leo." in bodies
    assert "Alex invited you to Winter Junior Camp for Mia." in bodies
    signup = [c for c in (await api.get("/v1/todo", headers=dave_phone)).json()["cards"] if c["kind"] == "event_invite"]
    assert len(signup) == 2
    assert all(c["path"].startswith(f"/e/{camp_id}?option=") for c in signup)
    repeat = await api.post("/v1/coach/invites", headers=keyed(w["teacher_headers"]), json={"playerIds": [w["mia"]["id"]], "eventId": camp_id})
    assert repeat.json()["sent"] == 0
    assert repeat.json()["skipped"] == [{"name": "Mia Chen", "reason": "Already signed up"}]
    detail = (await api.get(f"/v1/host/events/{camp_id}", headers=w["teacher_headers"])).json()
    registered = await api.post(
        f"/v1/events/{camp_id}/registrations",
        headers=keyed(w["maya_headers"]),
        json={"optionId": detail["options"][0]["id"], "playerId": w["maya"]["playerId"], "photoConsent": True},
    )
    assert registered.status_code == 201, registered.text[:300]
    signed = await api.post("/v1/coach/invites", headers=keyed(w["teacher_headers"]), json={"playerIds": [w["maya"]["playerId"]], "eventId": camp_id})
    assert signed.json()["skipped"] == [{"name": "Maya Lopez", "reason": "Already signed up"}]
    lesson = await world.lesson(w["teacher"], title="Junior Group", audience="juniors", capacity=8)
    for_class = await api.post(
        "/v1/coach/invites",
        headers=keyed(w["teacher_headers"]),
        json={"playerIds": [w["mia"]["id"], w["leo"]["id"]], "offeringId": lesson["offering"]["id"]},
    )
    assert for_class.json()["sent"] == 2 and for_class.json()["skipped"] == []
    again = [m["body"] for m in (await api.get(f"/v1/threads/{direct['id']}/messages", headers=dave_phone)).json()["messages"]]
    assert "Alex invited Mia to Junior Group." in again
    assert "Alex invited Leo to Junior Group." in again
    invited = [c for c in (await api.get("/v1/todo", headers=dave_phone)).json()["cards"] if c["kind"] == "invite"]
    assert len(invited) == 2
    assert all(c["path"].startswith("/b/") for c in invited)


async def test_adult_join_connects_coach_and_client(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, teacher_headers = await coach("Join Connector")
    _, grown_headers = await player("Grown Client")
    joined = await api.post("/v1/me/coaches", headers=keyed(grown_headers), json={"code": await invite_code(api, teacher_headers)})
    assert joined.status_code in (200, 201), joined.text[:300]
    again = await api.post("/v1/connection-requests", headers=keyed(grown_headers), json={"userId": teacher["userId"]})
    assert again.status_code == 409, again.text[:200]
    assert again.json()["error"]["details"]["reason"] == "connected"


async def test_session_invite_reaches_connected_family(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await family_world(api)
    group = await world.lesson(w["teacher"], title="Invite Clinic", capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    for player_id in (w["mia"]["id"], w["maya"]["playerId"]):
        invited = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=keyed(w["teacher_headers"]), json={"playerId": player_id})
        assert invited.status_code == 201, invited.text[:300]
        assert invited.json()["status"] == "invited"


async def test_session_phone_invite_honors_find_by_phone(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, teacher_headers = await coach("Phone Invite Coach")
    group = await world.lesson(teacher, title="Phone Clinic", capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    hidden, hidden_headers = await player("Hidden Hilma")
    changed = await api.patch("/v1/me/privacy", headers=hidden_headers, json={"findByPhone": "none"})
    assert changed.status_code == 200, changed.text[:300]
    refused = await api.post(f"/v1/coach/sessions/{session['id']}/phone-invites", headers=keyed(teacher_headers), json={"phone": hidden["phone"]})
    assert refused.status_code == 403, refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "not_visible"
    open_target, open_headers = await player("Open Ollie")
    changed = await api.patch("/v1/me/privacy", headers=open_headers, json={"findByPhone": "connections"})
    assert changed.status_code == 200, changed.text[:300]
    refused = await api.post(f"/v1/coach/sessions/{session['id']}/phone-invites", headers=keyed(teacher_headers), json={"phone": open_target["phone"]})
    assert refused.status_code == 403, refused.text[:200]
    asked = await api.post("/v1/connection-requests", headers=keyed(open_headers), json={"userId": teacher["userId"]})
    assert asked.status_code == 201, asked.text[:300]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=keyed(teacher_headers), json={})
    assert accepted.status_code == 201, accepted.text[:300]
    invited = await api.post(f"/v1/coach/sessions/{session['id']}/phone-invites", headers=keyed(teacher_headers), json={"phone": open_target["phone"]})
    assert invited.status_code == 201, invited.text[:300]
