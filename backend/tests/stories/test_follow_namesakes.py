from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

FOLLOWS = "/v1/follows"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_follow_lists_flag_namesakes(api: httpx.AsyncClient) -> None:
    priya = await world.player("Priya Nair")
    sam_fremont = await world.player("Sam Lee")
    sam_other = await world.player("Sam Lee")
    alex = await world.coach("Alex Rivera")
    mine = await on_the_phone(priya)
    await api.post(FOLLOWS, headers=_new(mine), json={"userId": sam_other["userId"]})
    await api.post(FOLLOWS, headers=_new(mine), json={"userId": alex["userId"]})
    await api.post(FOLLOWS, headers=_new(await on_the_phone(sam_other)), json={"userId": priya["userId"]})
    await api.post(FOLLOWS, headers=_new(await on_the_phone(alex)), json={"userId": priya["userId"]})
    following = {p["userId"]: p for p in (await api.get(f"{FOLLOWS}/following", headers=mine)).json()["items"]}
    handles = await db.db.query("SELECT username FROM users WHERE id = ANY($1)", [[sam_fremont["userId"], sam_other["userId"]]])
    assert len({h["username"] for h in handles}) == 2
    [handle] = await db.db.query("SELECT username FROM users WHERE id = $1", [sam_other["userId"]])
    assert (following[sam_other["userId"]]["showUsername"], following[sam_other["userId"]]["username"]) == (True, handle["username"])
    assert following[alex["userId"]]["showUsername"] is False
    followers = {p["userId"]: p for p in (await api.get(f"{FOLLOWS}/followers", headers=mine)).json()["items"]}
    assert followers[sam_other["userId"]]["showUsername"] is True
    assert followers[alex["userId"]]["showUsername"] is False
    connected = {p["userId"]: p for p in (await api.get(f"{FOLLOWS}/connected", headers=mine)).json()["items"]}
    assert connected[sam_other["userId"]]["showUsername"] is True
    assert connected[alex["userId"]]["showUsername"] is False
