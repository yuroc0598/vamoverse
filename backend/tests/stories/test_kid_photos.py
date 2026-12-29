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


async def test_kid_photo_visible_to_family_and_coach_only(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, audience="juniors", capacity=4, levelTiers=["green_ball"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    session_id = row["id"]
    dave, dave_headers = await player("Dave Kim")
    sara, sara_headers = await player("Sara Lee")
    noah = await add_kid(api, dave_headers, "Noah Kim")
    mia = await add_kid(api, dave_headers, "Mia Kim")
    leo = await add_kid(api, sara_headers, "Leo Lee")
    photo = await api.put(f"/v1/players/{mia['id']}/photo", headers=dave_headers, json={"image": RED_DOT})
    assert photo.status_code == 200, photo.text[:300]
    photo_url = photo.json()["photoUrl"]
    assert photo_url
    await book(api, dave, session_id, playerIds=[mia["id"]])
    await book(api, sara, session_id, playerIds=[leo["id"]])
    page = await api.get("/v1/me", headers=dave_headers)
    [family] = [g for g in page.json()["groups"] if g["key"] == "family"]
    assert [(r["title"], r["photoUrl"]) for r in family["rows"] if r["key"].startswith("kid:")] == [
        ("Mia Kim", photo_url),
        ("Noah Kim", None),
    ]
    listed = await api.get("/v1/players", headers=dave_headers)
    assert sorted(p["id"] for p in listed.json()["items"] if p.get("guardianUserId")) == sorted([mia["id"], noah["id"]])
    clients = await api.get("/v1/coach/clients", headers=teacher_headers)
    [mia_client] = [c for c in clients.json()["items"] if c["playerId"] == mia["id"]]
    assert mia_client["photoUrl"] == photo_url
    detail = await api.get(f"/v1/coach/clients/{mia['id']}", headers=teacher_headers)
    assert detail.json()["photoUrl"] == photo_url
    roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=teacher_headers)
    [mia_row] = [r for r in roster.json()["items"] if r["playerId"] == mia["id"]]
    assert mia_row["photoUrl"] == photo_url
    seen_by_sara = await api.get(f"/v1/sessions/{session_id}", headers=sara_headers)
    assert seen_by_sara.status_code == 200, seen_by_sara.text[:300]
    assert photo_url not in seen_by_sara.text
    sara_me = await api.get("/v1/me", headers=sara_headers)
    assert photo_url not in sara_me.text
    sara_family = await api.get("/v1/players", headers=sara_headers)
    assert photo_url not in sara_family.text
    sara_bookings = await api.get("/v1/bookings", headers=sara_headers)
    assert photo_url not in sara_bookings.text
    archived = await api.patch(f"/v1/coach/clients/{mia['id']}", headers=teacher_headers, json={"status": "archived"})
    assert archived.status_code == 204, archived.text[:200]
    archived_list = await api.get("/v1/coach/clients", headers=teacher_headers, params={"includeArchived": True})
    [mia_archived] = [c for c in archived_list.json()["items"] if c["playerId"] == mia["id"]]
    assert mia_archived["photoUrl"] is None
    roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=teacher_headers)
    [mia_row] = [r for r in roster.json()["items"] if r["playerId"] == mia["id"]]
    assert mia_row["photoUrl"] is None
    noah_photo = await api.put(f"/v1/players/{noah['id']}/photo", headers=dave_headers, json={"image": RED_DOT})
    assert noah_photo.status_code == 200, noah_photo.text[:300]
    await book(api, dave, session_id, playerIds=[noah["id"]])
    noah_page = await api.get(f"/v1/coach/players/{noah['id']}", headers=teacher_headers)
    assert noah_page.json()["photoUrl"] == noah_photo.json()["photoUrl"]
    assert [(f["name"], f["photoUrl"]) for f in noah_page.json()["family"]] == [("Mia Kim", None), ("Noah Kim", noah_photo.json()["photoUrl"])]
    assert photo_url not in noah_page.text
