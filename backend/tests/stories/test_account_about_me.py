import httpx

from tests import world
from tests.api.people import on_the_phone


async def _about(api: httpx.AsyncClient, headers: dict) -> object:
    read = await api.get("/v1/me/account", headers=headers)
    assert read.status_code == 200, read.text[:200]
    return read.json()["aboutMe"]


async def _patch(api: httpx.AsyncClient, headers: dict, body: dict) -> httpx.Response:
    return await api.patch("/v1/me/account", headers=headers, json=body)


async def test_about_me_trims_keeps_breaks_and_clears(api: httpx.AsyncClient) -> None:
    phone = await on_the_phone(await world.player("Intro Person"))
    saved = await _patch(api, phone, {"aboutMe": "  line one\nline two  "})
    assert saved.status_code == 200, saved.text[:200]
    assert await _about(api, phone) == "line one\nline two"
    assert (await _patch(api, phone, {"aboutMe": "   "})).status_code == 200
    assert await _about(api, phone) is None
    assert (await _patch(api, phone, {"aboutMe": "hello"})).status_code == 200
    assert (await _patch(api, phone, {"city": "Berkeley"})).status_code == 200
    assert await _about(api, phone) == "hello"


async def test_about_me_counts_characters_and_refuses_controls(api: httpx.AsyncClient) -> None:
    phone = await on_the_phone(await world.player("Emoji Person"))
    fitting = await _patch(api, phone, {"aboutMe": "🙂" * 500})
    assert fitting.status_code == 200, fitting.text[:200]
    assert len(await _about(api, phone)) == 500
    too_long = await _patch(api, phone, {"aboutMe": "🙂" * 501})
    assert too_long.status_code == 422, too_long.text[:200]
    control = await _patch(api, phone, {"aboutMe": "hi\x07there"})
    assert control.status_code == 422, control.text[:200]
    assert await _about(api, phone) == "🙂" * 500
