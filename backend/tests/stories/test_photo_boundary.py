import base64
import io

import httpx
from PIL import Image

from app.api.web_session import web_cookie_name
from app.core import db as _db
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.accounts.service.sessions import create_session, session_for_token
from tests import world
from tests.api.people import HERE, on_the_phone, refusal


def _image(color: tuple[int, int, int] = (200, 30, 30)) -> str:
    out = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(out, "PNG")
    return base64.b64encode(out.getvalue()).decode()


async def _web(actor: dict) -> tuple[str, dict]:
    made = await create_session(_db.db, actor["userId"], "web")
    session = await session_for_token(_db.db, made["token"])
    assert session is not None
    return chat_boundary_of(session["id"]), {"cookie": f"{web_cookie_name()}={made['token']}", "origin": HERE}


async def _avatar(user_id: str) -> str | None:
    [row] = await _db.db.query("SELECT avatar_url FROM users WHERE id = $1", [user_id])
    return row["avatar_url"]


async def _photo_count() -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM photos")
    return row["n"]


async def test_matching_boundary_sets_and_removes(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    boundary, headers = await _web(person)
    headers["X-Page-Session"] = boundary
    made = await api.put("/v1/me/photo", headers=headers, json={"image": _image()})
    assert made.status_code == 200, made.text[:200]
    assert await _avatar(person["userId"]) == made.json()["photoUrl"]
    gone = await api.delete("/v1/me/photo", headers=headers)
    assert gone.status_code == 200, gone.text[:200]
    assert await _avatar(person["userId"]) is None
    assert await _photo_count() == 0


async def test_foreign_boundary_writes_nothing(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    sam_phone = await on_the_phone(sam)
    made = await api.put("/v1/me/photo", headers=sam_phone, json={"image": _image((30, 30, 200))})
    assert made.status_code == 200, made.text[:200]
    before = [await _avatar(sam["userId"]), await _photo_count()]
    maya_boundary, _ = await _web(maya)
    _, sam_web = await _web(sam)
    sam_second_boundary, _ = await _web(sam)
    for boundary in (maya_boundary, sam_second_boundary):
        headers = {**sam_web, "X-Page-Session": boundary}
        denied = await api.put("/v1/me/photo", headers=headers, json={"image": _image()})
        assert refusal(denied) == (401, "unauthorized", "session_changed")
        denied_remove = await api.delete("/v1/me/photo", headers=headers)
        assert refusal(denied_remove) == (401, "unauthorized", "session_changed")
    assert [await _avatar(sam["userId"]), await _photo_count()] == before
    assert await _avatar(maya["userId"]) is None


async def test_malformed_boundary_never_writes(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    _, headers = await _web(person)
    for boundary in ("", "x"):
        sent = {**headers, "X-Page-Session": boundary}
        denied = await api.put("/v1/me/photo", headers=sent, json={"image": _image()})
        assert refusal(denied) == (401, "unauthorized", "session_changed")
        assert refusal(await api.delete("/v1/me/photo", headers=sent)) == (401, "unauthorized", "session_changed")
    assert await _avatar(person["userId"]) is None
    assert await _photo_count() == 0


async def test_no_boundary_behaves_as_before_and_bearer_ignores_any(api: httpx.AsyncClient) -> None:
    person = await world.player("Dana Cruz")
    kid = await world.junior(person, "Leo Cruz", 2014)
    _, headers = await _web(person)
    assert (await api.put("/v1/me/photo", headers=headers, json={"image": _image()})).status_code == 200
    phone = await on_the_phone(person)
    assert (await api.put("/v1/me/photo", headers=phone, json={"image": _image((30, 30, 200))})).status_code == 200
    assert (await api.put(f"/v1/players/{kid['id']}/photo", headers=headers, json={"image": _image((30, 200, 30))})).status_code == 200
    assert (await api.delete(f"/v1/players/{kid['id']}/photo", headers=headers)).status_code == 200
    assert (await api.delete("/v1/me/photo", headers=phone)).status_code == 200
    sent = {**phone, "X-Page-Session": "anything"}
    assert (await api.put("/v1/me/photo", headers=sent, json={"image": _image()})).status_code == 200
