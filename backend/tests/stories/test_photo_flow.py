import base64
import io

import httpx
from PIL import Image

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


def _image() -> str:
    out = io.BytesIO()
    Image.new("RGB", (600, 600), (200, 30, 30)).save(out, "PNG")
    return base64.b64encode(out.getvalue()).decode()


async def test_own_photo_flow_is_a_sized_jpeg_behind_a_random_link(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Reyes")
    phone = await on_the_phone(person)
    made = await api.put("/v1/me/photo", headers=phone, json={"image": _image()})
    assert made.status_code == 200, made.text[:200]
    photo_url = made.json()["photoUrl"]
    assert photo_url.startswith("/api/photos/pho_") and len(photo_url) > len("/api/photos/pho_") + 20
    assert (await api.get("/v1/me/account", headers=phone)).json()["photoUrl"] == photo_url
    seen = await api.get(photo_url)
    assert seen.status_code == 200
    assert seen.headers["content-type"] == "image/jpeg"
    assert "max-age" in seen.headers["cache-control"]
    assert len((await _db.db.query("SELECT id FROM photos")) or []) == 1
    again = await api.put("/v1/me/photo", headers=phone, json={"image": _image()})
    assert again.status_code == 200, again.text[:200]
    assert again.json()["photoUrl"] != photo_url
    assert (await api.get(photo_url)).status_code == 404
    assert len((await _db.db.query("SELECT id FROM photos")) or []) == 1
    gone = await api.delete("/v1/me/photo", headers=phone)
    assert gone.status_code == 200, gone.text[:200]
    assert gone.json() == {"photoUrl": None}
    assert (await api.get(again.json()["photoUrl"])).status_code == 404
    assert (await api.get("/api/photos/../../etc/passwd")).status_code in (404, 422)
    assert await _db.db.query("SELECT id FROM photos") == []


async def test_coach_client_page_shows_the_kid_photo_until_archived(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    kid = await world.junior(parent, "Mia Kim", 2014)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    made = await api.put(f"/v1/players/{kid['id']}/photo", headers=phone, json={"image": _image()})
    assert made.status_code == 200, made.text[:200]
    photo_url = made.json()["photoUrl"]
    listed = (await api.get("/v1/players", headers=phone)).json()["items"]
    assert next(row for row in listed if row["id"] == kid["id"])["photoUrl"] == photo_url
    offering = await world.lesson(teacher, title="Juniors", audience="juniors", capacity=6, methods=["cash"], priceCents=3000)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [kid["id"]]})
    assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(teacher)
    page = await api.get(f"/v1/coach/clients/{kid['id']}", headers=coach_phone)
    assert page.status_code == 200, page.text[:200]
    assert page.json()["photoUrl"] == photo_url
    archived = await api.patch(f"/v1/coach/clients/{kid['id']}", headers=coach_phone, json={"status": "archived"})
    assert archived.status_code in (200, 204), archived.text[:200]
    assert photo_url not in (await api.get(f"/v1/coach/clients/{kid['id']}", headers=coach_phone)).text
