import base64
import io
from datetime import UTC, date, datetime, time

import httpx
from PIL import Image

from app.core import db as _db
from app.domains.accounts.service.sessions import create_session
from tests import world
from tests.api.people import on_the_phone, on_the_website


async def _world(api: httpx.AsyncClient) -> dict:
    del api
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    kid = await world.junior(parent, "Mia Kim", 2014)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    offering = await world.lesson(teacher, audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    booked = await world.booked(parent, session["id"], playerIds=[kid["id"]])
    assert booked["booking"]["status"] == "confirmed"
    return {"teacher": teacher, "parent": parent, "phone": phone, "kid": kid}


async def _photo_id(api: httpx.AsyncClient, headers: dict, player_id: str | None, image: str) -> str:
    path = f"/v1/players/{player_id}/photo" if player_id else "/v1/me/photo"
    made = await api.put(path, headers=headers, json={"image": image})
    assert made.status_code == 200, made.text[:200]
    return made.json()["photoUrl"].split("/")[-1]


async def _denied(answer: httpx.Response) -> None:
    assert answer.status_code == 404, answer.text[:200]
    assert answer.text == "Not found"
    assert answer.headers["cache-control"] == "no-store"


async def test_archived_removed_or_superseded_kid_photo_goes_dark(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach_phone = await on_the_phone(w["teacher"])
    photo = await _photo_id(api, w["phone"], w["kid"]["id"], _image())
    url = f"/api/photos/{photo}"
    assert (await api.get(url, headers=coach_phone)).status_code == 200
    archived = await api.patch(f"/v1/coach/clients/{w['kid']['id']}", headers=coach_phone, json={"status": "archived"})
    assert archived.status_code in (200, 204), archived.text[:200]
    await _denied(await api.get(url, headers=coach_phone))
    assert (await api.get(url, headers=w["phone"])).status_code == 200
    await _db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [w["kid"]["id"]])
    await _denied(await api.get(url, headers=w["phone"]))
    await _denied(await api.get(url, headers=coach_phone))
    await _db.db.query("UPDATE players SET removed_at = NULL WHERE id = $1", [w["kid"]["id"]])
    assert (await api.get(url, headers=w["phone"])).status_code == 200
    await _db.db.query("UPDATE players SET avatar_url = NULL WHERE id = $1", [w["kid"]["id"]])
    await _denied(await api.get(url, headers=w["phone"]))
    await _denied(await api.get(url, headers=coach_phone))


async def test_password_reset_session_reads_no_kid_photo(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    photo = await _photo_id(api, w["phone"], w["kid"]["id"], _image())
    url = f"/api/photos/{photo}"
    until = datetime.combine(date.fromisoformat(world.in_days(1)), time.max, tzinfo=UTC)
    for person in (w["parent"], w["teacher"]):
        reset = await create_session(_db.db, person["userId"], "app", password_reset_until=until)
        reset_headers = {"authorization": f"Bearer {reset['token']}"}
        await _denied(await api.get(url, headers=reset_headers))
        assert (await api.get(url, headers=await on_the_phone(person))).status_code == 200


async def test_adult_photos_stay_public_with_a_year_cache(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    photo = await _photo_id(api, phone, None, _image())
    url = f"/api/photos/{photo}"
    stranger = await on_the_phone(await world.player("Sara Lee"))
    for headers in ({}, stranger, {"authorization": "Bearer garbage"}, phone):
        seen = await api.get(url, headers=headers)
        assert seen.status_code == 200, seen.text[:200]
        assert seen.headers["cache-control"] == "private, max-age=31536000, immutable"
        assert "vary" not in seen.headers


async def test_kid_link_never_leaks_into_discovery(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    photo = await _photo_id(api, w["phone"], w["kid"]["id"], _image())
    stranger = await on_the_phone(await world.player("Sam Stranger"))
    seen = await api.post("/v1/people/search", headers=stranger, json={"query": "Kim"})
    assert seen.status_code == 200, seen.text[:200]
    assert photo not in seen.text
    listed = await api.get("/v1/players", headers=stranger)
    assert photo not in listed.text
    me = await api.get("/v1/me", headers=stranger)
    assert photo not in me.text


async def test_cookie_auth_matches_bearer_for_photos(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    photo = await _photo_id(api, w["phone"], w["kid"]["id"], _image())
    url = f"/api/photos/{photo}"
    web = await on_the_website(w["parent"])
    assert (await api.get(url, headers=web)).status_code == 200


def _image() -> str:

    out = io.BytesIO()
    Image.new("RGB", (600, 600), (200, 30, 30)).save(out, "PNG")
    return base64.b64encode(out.getvalue()).decode()


async def test_coach_cannot_set_a_kid_photo_and_blocked_coach_reads_nothing(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach_phone = await on_the_phone(w["teacher"])
    denied = await api.put(f"/v1/players/{w['kid']['id']}/photo", headers=coach_phone, json={"image": _image()})
    assert denied.status_code == 403, denied.text[:200]
    photo = await _photo_id(api, w["phone"], w["kid"]["id"], _image())
    url = f"/api/photos/{photo}"
    assert (await api.get(url, headers=coach_phone)).status_code == 200
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [w["teacher"]["providerId"], w["parent"]["userId"]])
    assert (await api.get(url, headers=coach_phone)).status_code == 404
