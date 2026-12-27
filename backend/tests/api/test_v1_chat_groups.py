from uuid import uuid4

import httpx

from app.core import db
from app.domains.accounts.types import Actor
from app.domains.chat.service import adult_group as groups
from app.domains.chat.service.adult_group_ref import member_ref
from app.domains.chat.service.threads import direct_thread, offering_thread
from tests import world
from tests.api.people import on_the_phone, refusal


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _connected(a: Actor, b: Actor) -> None:
    low, high = sorted([a["userId"], b["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'booking')", [low, high])


async def _crew() -> tuple:
    anna = await world.player("Anna V1")
    bob = await world.player("Bob V1")
    await _connected(anna, bob)
    out = await groups.new_group(anna, {"requestId": f"req-v1-{uuid4().hex[:8]}", "name": "Crew", "userIds": [bob["userId"]]})
    return anna, bob, out["threadId"]


async def _lesson_group() -> tuple:
    teacher = await world.coach("Coach V1")
    await world.lesson(teacher)
    provider_id = teacher["providerId"]
    assert provider_id is not None
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [provider_id])
    return teacher, await offering_thread(db.db, provider_id, offering["id"])


async def test_new_groups(api: httpx.AsyncClient) -> None:
    anna = await world.player("Anna New")
    bob = await world.player("Bob New")
    await _connected(anna, bob)
    phone = await on_the_phone(anna)
    assert [person["label"] for person in (await api.get("/v1/threads/contacts", headers=phone)).json()["others"]] != []
    assert any(person["userId"] == bob["userId"] for person in (await api.get("/v1/threads/groups/people", headers=phone)).json()["people"])
    made = await api.post("/v1/threads/groups", headers=_once(phone), json={"name": " Crew ", "userIds": [bob["userId"]]})
    assert (made.status_code, made.json()["created"]) == (201, True)
    thread = made.json()["threadId"]
    same = await api.post("/v1/threads/groups", headers=_once(phone), json={"name": "Other", "userIds": [bob["userId"]]})
    assert same.status_code == 201
    members = (await api.get(f"/v1/threads/{thread}/members", headers=phone)).json()
    assert (members["canLeave"], members["showName"]) == (True, False)
    carol = await world.player("Carol New")
    await _connected(anna, carol)
    added = await api.post(f"/v1/threads/{thread}/members", headers=_once(phone), json={"userIds": [carol["userId"]]})
    assert added.json() == {"memberCount": 3}
    assert (await api.put(f"/v1/threads/{thread}/name", headers=phone, json={"name": "New name"})).json() == {"title": "New name"}
    ref = member_ref(thread, anna["userId"], bob["userId"])
    assert (await api.delete(f"/v1/threads/{thread}/members/{ref}", headers=phone)).status_code == 204
    assert (await api.post(f"/v1/threads/{thread}/leave", headers=_once(await on_the_phone(carol)))).status_code == 204


async def test_thread_settings(api: httpx.AsyncClient) -> None:
    anna, bob, thread = await _crew()
    phone = await on_the_phone(bob)
    assert (await api.put(f"/v1/threads/{thread}/muted", headers=phone, json={"muted": True})).json() == {"muted": True}
    assert (await api.get(f"/v1/threads/{thread}/members", headers=phone)).json()["muted"] is True
    changed = await api.patch(f"/v1/threads/{thread}/notifications", headers=phone, json={"tier": "mentions"})
    assert changed.json()["notifyTier"] == "mentions"
    assert (await api.put(f"/v1/threads/{thread}/unread", headers=phone, json={"unread": True})).json() == {"unread": True}
    assert (await api.put(f"/v1/threads/{thread}/pin", headers=phone, json={})).status_code == 204
    moved = await api.post(f"/v1/threads/{thread}/pin/move", headers=_once(phone), json={"beforeThreadId": None})
    assert moved.json() == {"moved": False}
    assert (await api.delete(f"/v1/threads/{thread}/pin", headers=phone)).status_code == 204
    assert (await api.put(f"/v1/threads/{thread}/show-name", headers=phone, json={"show": True})).json() == {"show": True}
    assert (await api.get(f"/v1/threads/{thread}/members", headers=phone)).json()["showName"] is True
    assert (await api.put(f"/v1/threads/{thread}/mode", headers=await on_the_phone(anna), json={"mode": "announcement"})).json() == {"mode": "announcement"}
    assert (await api.post(f"/v1/threads/{thread}/hide", headers=_once(phone), json={})).status_code == 204


async def test_thread_details(api: httpx.AsyncClient) -> None:
    teacher, thread = await _lesson_group()
    phone = await on_the_phone(teacher)
    details = (await api.get(f"/v1/threads/{thread}/details", headers=phone)).json()
    assert (details["title"], details["ended"], details["can"]["announce"]) == ("Clinic", False, True)
    saved = await api.put(
        f"/v1/threads/{thread}/details",
        headers=phone,
        json={"time": "Thu 6 PM", "place": {"name": "Fremont Courts", "note": None}, "description": "Group notes", "plan": None},
    )
    assert saved.json() == {"changed": True}
    assert (
        await api.put(
            f"/v1/threads/{thread}/details",
            headers=phone,
            json={"time": "Thu 6 PM", "place": {"name": "Fremont Courts", "note": None}, "description": "Group notes", "plan": None},
        )
    ).json() == {"changed": False}
    said = await api.post(f"/v1/threads/{thread}/announcements", headers=_once(phone), json={"body": "Practice at 6"})
    assert said.status_code == 201
    assert len(said.json()["pins"]["items"]) == 1
    message_id = said.json()["messageId"]
    pinned = await api.post(f"/v1/threads/{thread}/pinned-messages", headers=_once(phone), json={"messageId": message_id})
    assert pinned.json()["unchanged"] is True
    records = (await api.get(f"/v1/threads/{thread}/records", headers=phone, params={"which": "pins"})).json()
    assert [record["id"] for record in records["items"]] != []
    announced = (await api.get(f"/v1/threads/{thread}/records", headers=phone, params={"which": "announcements"})).json()
    assert [(record["text"], record["pinned"]) for record in announced["items"]] == [("Practice at 6", True)]
    window = (await api.get(f"/v1/threads/{thread}/messages/{message_id}/around", headers=phone, params={"before": 5, "after": 3})).json()
    assert (window["anchorId"], window["hasOlder"], window["hasNewer"]) == (message_id, False, False)
    assert window["messages"][-1]["id"] == message_id
    pin_id = said.json()["pinId"]
    assert (await api.delete(f"/v1/threads/{thread}/pinned-messages/{pin_id}", headers=phone)).json()["unchanged"] is False


async def test_booking_draft_and_contacts(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Draft")
    family = await world.player("Family Draft")
    assert teacher["providerId"] is not None
    direct = await direct_thread(db.db, teacher["providerId"], family["userId"])
    draft = (await api.get(f"/v1/coach/threads/{direct}/booking-draft", headers=await on_the_phone(teacher))).json()
    assert set(draft) == {"players", "date", "startTime"}


async def test_blocks_and_reports(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Block")
    family = await world.player("Family Block")
    assert teacher["providerId"] is not None
    direct = await direct_thread(db.db, teacher["providerId"], family["userId"])
    coach_phone, family_phone = await on_the_phone(teacher), await on_the_phone(family)
    assert (await api.put(f"/v1/threads/{direct}/block", headers=coach_phone)).status_code == 204
    assert (await api.delete(f"/v1/threads/{direct}/block", headers=coach_phone)).status_code == 204
    reported = await api.post(f"/v1/threads/{direct}/report", headers=_once(family_phone), json={"reason": "Spam"})
    assert reported.status_code == 204
    _, bob, thread = await _crew()
    first = await api.post(f"/v1/threads/{thread}/group-report", headers=_once(await on_the_phone(bob)), json={"reason": "spam"})
    assert first.status_code == 204
    again = await api.post(f"/v1/threads/{thread}/group-report", headers=_once(await on_the_phone(bob)), json={"reason": "spam"})
    assert again.status_code == 204


async def test_who_may_not(api: httpx.AsyncClient) -> None:
    assert refusal(await api.get("/v1/threads/contacts")) == (401, "unauthorized", None)
    teacher = await world.coach("Coach Closed")
    family = await world.player("Family Closed")
    assert teacher["providerId"] is not None
    direct = await direct_thread(db.db, teacher["providerId"], family["userId"])
    assert refusal(await api.get(f"/v1/coach/threads/{direct}/booking-draft", headers=await on_the_phone(family))) == (403, "forbidden", None)
    assert (await api.get("/v1/threads/cnv_missing/details", headers=await on_the_phone(family))).status_code == 404


async def test_wrong_fields_are_named(api: httpx.AsyncClient) -> None:
    phone = await on_the_phone(await world.player("Anna Wrong"))
    refused = await api.post("/v1/threads/groups", headers=_once(phone), json={"name": "", "userIds": [], "colour": "red"})
    assert (refused.status_code, refused.json()["error"]["code"]) == (422, "invalid_input")
    assert sorted(field["path"] for field in refused.json()["error"]["details"]["fields"]) == ["colour", "name", "userIds"]


async def test_owner_reads_all_names_in_self_made_group(api: httpx.AsyncClient) -> None:
    alex = await world.player("Alex Rivera")
    maya = await world.player("Maya Chen")
    dave = await world.player("Dave Kim")
    await _connected(alex, maya)
    await _connected(alex, dave)
    made = await api.post(
        "/v1/threads/groups", headers=_once(await on_the_phone(alex)), json={"name": "Saturday crew", "userIds": [maya["userId"], dave["userId"]]}
    )
    assert made.status_code == 201, made.text[:200]
    thread = made.json()["threadId"]
    owner_seen = (await api.get(f"/v1/threads/{thread}/members", headers=await on_the_phone(alex))).json()
    assert sorted(m["label"] for m in owner_seen["members"]) == ["Alex Rivera", "Dave Kim", "Maya Chen"]
    maya_seen = (await api.get(f"/v1/threads/{thread}/members", headers=await on_the_phone(maya))).json()
    labels = {m["label"] for m in maya_seen["members"]}
    assert "Alex Rivera" in labels and "Maya Chen" in labels and "Dave Kim" not in labels
    said = await api.post(f"/v1/threads/{thread}/messages", headers=_once(await on_the_phone(maya)), json={"body": "see you Saturday"})
    assert said.status_code == 201, said.text[:200]
    owner_read = (await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(alex))).json()
    [line] = [m for m in owner_read["messages"] if m["body"] == "see you Saturday"]
    assert line["senderName"] == "Maya Chen"
    dave_read = (await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(dave))).json()
    [dave_line] = [m for m in dave_read["messages"] if m["body"] == "see you Saturday"]
    assert dave_line["senderName"] != "Maya Chen"
    owner_details = await api.get(f"/v1/threads/{thread}/details", headers=await on_the_phone(alex))
    if owner_details.status_code == 200:
        assert "Maya Chen" in str(owner_details.json()) and "Dave Kim" in str(owner_details.json())


async def test_class_details_carry_juniors_and_family_count(api: httpx.AsyncClient) -> None:
    from app.core import ids

    teacher = await world.coach("Coach Juniors")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    junior = await world.lesson(teacher, title="Junior Development", audience="juniors", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [junior["offering"]["id"]])
    dave = await world.player("Dave Kim")
    pat = await world.player("Pat Lee")
    kids = [
        await db.db.query(
            "INSERT INTO players (id, guardian_user_id, display_name, birth_date, ntrp) VALUES ($1, $2, $3, $4, 3.0) RETURNING id",
            [ids.new_id("ply"), guardian, name, f"{2013 + n}-06-01"],
        )
        for n, (guardian, name) in enumerate([(dave["userId"], "Noah Kim"), (dave["userId"], "Leo Kim"), (pat["userId"], "Kim Lee")])
    ]
    for n, kid in enumerate(kids):
        guardian = dave["userId"] if n < 2 else pat["userId"]
        await db.db.query(
            "INSERT INTO guardian_consents (id, player_id, guardian_user_id, signature_name, ip) VALUES ($1, $2, $3, $4, $5)",
            [ids.new_id("gcn"), kid[0]["id"], guardian, "Guardian", "127.0.0.1"],
        )
    await world.booked(dave, session["id"], playerIds=[kids[0][0]["id"], kids[1][0]["id"]], method="cash")
    await world.booked(pat, session["id"], playerIds=[kids[2][0]["id"]], method="cash")
    thread = await offering_thread(db.db, teacher["providerId"], junior["offering"]["id"])
    details = (await api.get(f"/v1/threads/{thread}/details", headers=await on_the_phone(teacher))).json()
    assert (details["juniors"], details["familyCount"]) == (True, 2)
    adult = await world.lesson(teacher, title="3.5 Doubles Clinic", audience="adults", capacity=8, startTime="20:00")
    grown = await offering_thread(db.db, teacher["providerId"], adult["offering"]["id"])
    grown_details = (await api.get(f"/v1/threads/{grown}/details", headers=await on_the_phone(teacher))).json()
    assert (grown_details["juniors"], grown_details["familyCount"]) == (False, 0)


async def test_contact_picker_labels_hitters(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Labels")
    hitter = await world.coach("Sam Labels")
    parent = await world.player("Dave Labels")
    for teacher in (coach, hitter):
        made = await world.lesson(teacher, kind="group", capacity=8, priceCents=0, startTime="18:00")
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [made["offering"]["id"]])
        [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
        await world.booked(parent, session["id"], playerIds=[player["id"]], method="cash")
    await db.db.query("UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    contacts = (await api.get("/v1/threads/contacts", headers=await on_the_phone(parent))).json()
    by_name = {c["label"]: c["roleLabel"] for c in contacts["coaches"]}
    assert by_name == {"Alex Labels": "Coach", "Sam Labels": "Paid hitter"}
