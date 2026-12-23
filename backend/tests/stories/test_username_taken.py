import httpx

from tests import world
from tests.api.people import on_the_phone, refusal


async def test_second_account_cannot_take_a_username(api: httpx.AsyncClient) -> None:
    first = await on_the_phone(await world.player("Amy Pond"))
    second = await on_the_phone(await world.player("Rory Williams"))
    taken = await api.patch("/v1/me/account", headers=first, json={"username": "amypond"})
    assert taken.status_code == 200, taken.text[:200]
    denied = await api.patch("/v1/me/account", headers=second, json={"username": "amypond"})
    assert refusal(denied)[0:2] == (409, "conflict"), denied.text[:200]
    assert refusal(denied)[2] == "username_taken"
    kept = await api.get("/v1/me/account", headers=second)
    assert kept.json()["username"] != "amypond"


async def test_reserved_usernames_are_refused(api: httpx.AsyncClient) -> None:
    phone = await on_the_phone(await world.player("Amy Pond"))
    denied = await api.patch("/v1/me/account", headers=phone, json={"username": "support"})
    assert refusal(denied)[0:2] == (422, "invalid_input"), denied.text[:200]
    assert refusal(denied)[2] == "username_reserved"
