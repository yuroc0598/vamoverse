import httpx

from app.api.web_session import web_cookie_name
from app.core import db
from app.domains.accounts.types import Actor
from tests import world
from tests.api.people import on_the_phone, on_this_page, refusal

SIGN_OUT = "/v1/auth/sign-out"


async def _signed_in(api: httpx.AsyncClient, page: dict[str, str]) -> bool:
    return (await api.get("/v1/auth/session", headers={"cookie": page["cookie"]})).json() is not None


async def _two_pages(first: Actor, second: Actor) -> tuple[dict[str, str], dict[str, str]]:
    return await on_this_page(first), await on_this_page(second)


async def test_a_page_signs_out_only_its_own_sign_in(api: httpx.AsyncClient) -> None:
    maya, lee = await world.player("Maya Stone"), await world.player("Lee Park")
    for other in (maya, lee):
        page, now = await _two_pages(maya, other)
        stale = {**now, "X-Page-Session": page["X-Page-Session"]}
        assert refusal(await api.post(SIGN_OUT, headers=stale)) == (401, "unauthorized", "session_changed")
        assert await _signed_in(api, page)
        assert await _signed_in(api, now)


async def test_signing_out_a_page_leaves_the_cookie_to_the_next_sign_in(api: httpx.AsyncClient) -> None:
    page = await on_this_page(await world.player())
    left = await api.post(SIGN_OUT, headers=page)
    assert (left.status_code, left.headers.get("set-cookie")) == (204, None)
    assert not await _signed_in(api, page)
    assert (await api.post(SIGN_OUT, headers=page)).status_code == 204
    assert (await api.post(SIGN_OUT, headers={"X-Page-Session": page["X-Page-Session"], "origin": page["origin"]})).status_code == 204


async def test_signing_out_without_a_page_clears_the_cookie(api: httpx.AsyncClient) -> None:
    page = await on_this_page(await world.player())
    left = await api.post(SIGN_OUT, headers={"cookie": page["cookie"], "origin": page["origin"]})
    assert left.status_code == 204
    assert left.headers["set-cookie"].startswith(f"{web_cookie_name()}=")
    assert "Max-Age=0" in left.headers["set-cookie"]
    assert not await _signed_in(api, page)


async def test_the_app_signs_out_its_own_sign_in(api: httpx.AsyncClient) -> None:
    person = await world.player()
    phone, page = await on_the_phone(person), await on_this_page(person)
    assert (await api.post(SIGN_OUT, headers=phone)).status_code == 204
    assert await _signed_in(api, page)
    assert len(await db.db.query("SELECT 1 FROM auth_sessions WHERE revoked_at IS NULL AND user_id = $1", [person["userId"]])) == 1
