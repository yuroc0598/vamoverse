import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

ME = "/v1/me"


def _share(page: dict) -> dict | None:
    for group in page["groups"]:
        for row in group["rows"]:
            if row["key"] == "share":
                return row["share"]
    return None


async def test_me_share_row_for_player(api: httpx.AsyncClient, database: db.Db) -> None:
    player = await world.player("Priya Player")
    headers = await on_the_phone(player)
    code = (await api.get("/v1/qr", headers=headers)).json()["code"]
    share = _share((await api.get(ME, headers=headers)).json())
    assert share is not None
    assert share["url"].endswith(f"/q/{code}")
    assert share["text"] == f"Priya Player shared their Vamoverse page with you: {share['url']}"
    coach = await world.coach("Cora Coach")
    coach_share = _share((await api.get(ME, headers=await on_the_phone(coach))).json())
    assert coach_share is not None and "/p/" in coach_share["url"]
