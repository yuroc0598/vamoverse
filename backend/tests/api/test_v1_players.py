import httpx

from tests import world
from tests.api.people import on_the_phone


async def _parent_with_three(api: httpx.AsyncClient) -> tuple[dict, dict[str, str]]:
    parent = await world.player("Pat Order")
    await world.junior(parent, "Leo Order", 2016)
    await world.junior(parent, "Mia Order", 2014)
    await world.junior(parent, "Noah Order", 2018)
    return parent, await on_the_phone(parent)


async def test_players_list_children_oldest_first(api: httpx.AsyncClient) -> None:
    parent, headers = await _parent_with_three(api)
    items = (await api.get("/v1/players", headers=headers)).json()["items"]
    assert [(p["displayName"], p["guardianUserId"] is None) for p in items] == [
        (parent["displayName"], True),
        ("Mia Order", False),
        ("Leo Order", False),
        ("Noah Order", False),
    ]


async def test_me_family_tile_lists_children_oldest_first(api: httpx.AsyncClient) -> None:
    _, headers = await _parent_with_three(api)
    page = (await api.get("/v1/me", headers=headers)).json()
    family = next(group for group in page["groups"] if group["key"] == "family")
    assert [row["title"] for row in family["rows"] if row["key"].startswith("kid:")] == ["Mia Order", "Leo Order", "Noah Order"]
