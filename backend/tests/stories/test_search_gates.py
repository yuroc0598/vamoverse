import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _seeker(api: httpx.AsyncClient) -> dict:
    del api
    coach = await world.coach("Alex Rivera")
    return await on_the_phone(coach)


async def _seen(api: httpx.AsyncClient, headers: dict, query: str) -> list:
    found = await api.post("/v1/people/search", headers=headers, json={"query": query})
    assert found.status_code == 200, found.text[:200]
    return found.json()["results"]


@pytest.mark.parametrize("level", ["everyone", "connections", "none"])
async def test_name_search_respects_the_channel(api: httpx.AsyncClient, level: str) -> None:
    seeker = await _seeker(api)
    target = await world.player("Zelda Zebra")
    await _db.db.query("UPDATE users SET name_searchable = $2 WHERE id = $1", [target["userId"], level])
    seen = [row["userId"] for row in await _seen(api, seeker, "Zelda")]
    assert (target["userId"] in seen) is (level == "everyone")


async def test_handle_finds_when_name_does_not(api: httpx.AsyncClient) -> None:
    seeker = await _seeker(api)
    target = await world.player("Maya Chen")
    await _db.db.query("UPDATE users SET username = 'mayachen', name_searchable = 'none' WHERE id = $1", [target["userId"]])
    assert await _seen(api, seeker, "Maya Chen") == []
    assert target["userId"] in [row["userId"] for row in await _seen(api, seeker, "@mayachen")]
    await _db.db.query("UPDATE users SET find_by_username = 'none' WHERE id = $1", [target["userId"]])
    assert await _seen(api, seeker, "@mayachen") == []


async def test_contact_search_respects_its_channel(api: httpx.AsyncClient) -> None:
    seeker = await _seeker(api)
    target = await world.player("Pam Phones")
    await _db.db.query(
        "UPDATE users SET phone = '+14155550199', phone_verified_at = now(), find_by_phone = 'none',"
        " email = 'pam@example.com', find_by_email = 'none' WHERE id = $1",
        [target["userId"]],
    )
    assert await _seen(api, seeker, "+14155550199") == []
    assert await _seen(api, seeker, "pam@example.com") == []
    await _db.db.query("UPDATE users SET find_by_phone = 'everyone', find_by_email = 'everyone' WHERE id = $1", [target["userId"]])
    assert target["userId"] in [row["userId"] for row in await _seen(api, seeker, "+14155550199")]
    assert target["userId"] in [row["userId"] for row in await _seen(api, seeker, "pam@example.com")]


async def test_contact_lookup_and_name_search_find_parents(api: httpx.AsyncClient) -> None:
    seeker = await _seeker(api)
    parent = await world.player("Pat Parent")
    await _db.db.query(
        "UPDATE users SET plays_tennis = false, phone = '+14155550188', phone_verified_at = now(), email = 'pat@example.com' WHERE id = $1",
        [parent["userId"]],
    )
    assert parent["userId"] in [row["userId"] for row in await _seen(api, seeker, "pat@example.com")]
    assert parent["userId"] in [row["userId"] for row in await _seen(api, seeker, "+14155550188")]
    peer = await on_the_phone(await world.player("Sam Peer"))
    assert parent["userId"] in [row["userId"] for row in await _seen(api, peer, "Pat Parent")]


async def test_flag_off_falls_back_to_the_overall_switch(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_PRIVACY", "0")
    seeker = await _seeker(api)
    target = await world.player("Zelda Zebra")
    await _db.db.query(
        "UPDATE users SET find_visibility = 'none', name_searchable = 'everyone', find_by_username = 'everyone' WHERE id = $1",
        [target["userId"]],
    )
    assert await _seen(api, seeker, "Zelda") == []


async def test_flag_off_refuses_privacy_writes(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_PRIVACY", "0")
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    assert refusal(await api.patch("/v1/me/privacy", headers=phone, json={"findByName": "none"})) == (403, "forbidden", "privacy_off")
    assert refusal(await api.get("/v1/me/privacy", headers=phone)) == (403, "forbidden", "privacy_off")
