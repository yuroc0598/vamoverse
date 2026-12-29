import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, player

RED_DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="


async def add_kid(api: httpx.AsyncClient, headers: dict, name: str) -> dict:
    kid = await api.post(
        "/v1/players",
        headers=keyed(headers),
        json={"displayName": name, "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    return kid.json()


async def family_list(api: httpx.AsyncClient, headers: dict) -> list:
    listed = await api.get("/v1/players", headers=headers)
    assert listed.status_code == 200, listed.text[:200]
    body = listed.json()
    return body["items"] if isinstance(body, dict) else body


async def remove_kid(api: httpx.AsyncClient, headers: dict, player_id: str) -> httpx.Response:
    return await api.delete(f"/v1/players/{player_id}", headers=keyed(headers))


async def test_remove_kid_refused_until_history_settles(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, audience="juniors", capacity=4, levelTiers=["green_ball"])
    [session_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    session_id = session_id["id"]
    dave, dave_headers = await player("Dave Kim")
    mia = await add_kid(api, dave_headers, "Mia Kim")
    leo = await add_kid(api, dave_headers, "Leo Kim")
    photo = await api.put(f"/v1/players/{mia['id']}/photo", headers=dave_headers, json={"image": RED_DOT})
    assert photo.status_code == 200, photo.text[:300]
    await book(api, dave, session_id, playerIds=[mia["id"], leo["id"]])
    assert [(p["displayName"], p["upcomingCount"], p["settling"]) for p in await family_list(api, dave_headers)] == [
        ("Dave Kim", 0, False),
        ("Leo Kim", 1, False),
        ("Mia Kim", 1, False),
    ]
    refused = await remove_kid(api, dave_headers, mia["id"])
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["message"] == "Mia has 1 booking coming up. Cancel it first."
    assert refused.json()["error"]["details"]["reason"] == "kid_has_upcoming"
    assert refused.json()["error"]["details"]["upcomingCount"] == 1
    second = await world.lesson(teacher, audience="juniors", capacity=4, levelTiers=["green_ball"], startDate=world.in_days(9))
    [second_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [second["offering"]["id"]])
    await book(api, dave, second_id["id"], playerIds=[leo["id"]])
    refused = await remove_kid(api, dave_headers, leo["id"])
    assert refused.json()["error"]["message"] == "Leo has 2 bookings coming up. Cancel them first."
    assert refused.json()["error"]["details"]["upcomingCount"] == 2
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    [mia_booking] = await db.db.query("SELECT id FROM bookings WHERE player_id = $1", [mia["id"]])
    attended = await api.put(f"/v1/coach/bookings/{mia_booking['id']}/attendance", headers=teacher_headers, json={"outcome": "attended"})
    assert attended.status_code == 200, attended.text[:300]
    noted = await api.patch(f"/v1/coach/clients/{mia['id']}", headers=teacher_headers, json={"note": "Great forehand"})
    assert noted.status_code == 204, noted.text[:200]
    removed = await remove_kid(api, dave_headers, mia["id"])
    assert removed.status_code == 204, removed.text[:300]
    assert [p["displayName"] for p in await family_list(api, dave_headers)] == ["Dave Kim", "Leo Kim"]
    page = await api.get("/v1/me", headers=dave_headers)
    assert [r["title"] for r in page.json()["groups"][1]["rows"]] == ["Leo Kim", "Add your child"]
    gone = await api.post("/v1/bookings", headers=keyed(dave_headers), json={"sessionId": session_id, "playerIds": [mia["id"]]})
    assert gone.status_code == 404, gone.text[:200]
    assert await db.db.query("SELECT 1 FROM photos WHERE player_id = $1", [mia["id"]]) == []
    coach_page = await api.get(f"/v1/coach/players/{mia['id']}", headers=teacher_headers)
    assert coach_page.json()["playerName"] == "Mia Kim"
    assert coach_page.json()["removed"] is True
    assert coach_page.json()["notes"] == "Great forehand"
    assert coach_page.json()["bookFor"] is None
    assert coach_page.json()["photoUrl"] is None
    assert [(r["came"],) for r in coach_page.json()["history"]["rows"]] == [(True,)]
    assert [f["name"] for f in coach_page.json()["family"]] == ["Leo Kim", "Mia Kim"]
    leo_page = await api.get(f"/v1/coach/players/{leo['id']}", headers=teacher_headers)
    assert [f["name"] for f in leo_page.json()["family"]] == ["Leo Kim"]
    listed = await api.get("/v1/coach/clients", headers=teacher_headers)
    assert [c["playerName"] for c in listed.json()["items"]] == ["Leo Kim"]
    archived = await api.get("/v1/coach/clients", headers=teacher_headers, params={"includeArchived": True})
    assert [(c["playerName"], c["status"]) for c in archived.json()["items"]] == [("Leo Kim", "active"), ("Mia Kim", "archived")]
    contacts = await api.get("/v1/threads/contacts", headers=teacher_headers)
    assert [s["label"] for s in contacts.json()["students"]] == ["Dave Kim · Leo Kim"]
    found = await api.post("/v1/people/search", headers=teacher_headers, json={"query": "Dave"})
    assert [k["name"] for k in found.json()["results"][0]["kids"]] == ["Leo Kim"]
    later = await world.lesson(teacher, audience="juniors", capacity=4, levelTiers=["green_ball"], startDate=world.in_days(5))
    [later_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [later["offering"]["id"]])
    added = await api.post(f"/v1/coach/sessions/{later_id['id']}/players", headers=keyed(teacher_headers), json={"playerId": mia["id"]})
    assert added.status_code == 404, added.text[:200]
    assert added.json()["error"]["message"] == "Student not found."
    invited = await api.post("/v1/coach/invites", headers=keyed(teacher_headers), json={"playerIds": [mia["id"]], "offeringId": later["offering"]["id"]})
    assert invited.status_code == 404, invited.text[:200]
    assert invited.json()["error"]["message"] == "Student not found."


async def test_remove_kid_waits_for_settling_payment(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, audience="juniors", capacity=4, levelTiers=["green_ball"])
    [session_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    session_id = session_id["id"]
    dave, dave_headers = await player("Dave Kim")
    mia = await add_kid(api, dave_headers, "Mia Kim")
    made = await book(api, dave, session_id, playerIds=[mia["id"]])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    [row] = [p for p in await family_list(api, dave_headers) if p["id"] == mia["id"]]
    assert row["upcomingCount"] == 0 and row["settling"] is True
    refused = await remove_kid(api, dave_headers, mia["id"])
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["message"] == "Payments for lessons that just ended go through within a few hours."
    assert refused.json()["error"]["details"]["reason"] == "kid_payments_settling"
    attended = await api.put(f"/v1/coach/bookings/{made['booking']['id']}/attendance", headers=teacher_headers, json={"outcome": "attended"})
    assert attended.status_code == 200, attended.text[:300]
    [row] = [p for p in await family_list(api, dave_headers) if p["id"] == mia["id"]]
    assert row["upcomingCount"] == 0 and row["settling"] is False
    assert (await remove_kid(api, dave_headers, mia["id"])).status_code == 204
