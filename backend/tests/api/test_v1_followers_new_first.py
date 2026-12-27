from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

FOLLOWS = "/v1/follows"


async def test_new_followers_stand_on_top_newest_first(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    aaron = await world.player("Aaron Old")
    zed = await world.player("Amy Early")
    amy = await world.player("Zed Late")

    async def _follow(follower: dict) -> None:
        phone = await on_the_phone(follower)
        done = await api.post(FOLLOWS, headers={**phone, "Idempotency-Key": uuid4().hex}, json={"userId": maya["userId"]})
        assert done.status_code == 201, done.text[:200]

    await _follow(aaron)
    await _follow(zed)
    await _follow(amy)
    await db.db.query(
        "UPDATE follows SET created_at = now() - interval '3 hours' WHERE follower_user_id = $1 AND followed_user_id = $2",
        [aaron["userId"], maya["userId"]],
    )
    await db.db.query("UPDATE users SET followers_seen_at = now() - interval '150 minutes' WHERE id = $1", [maya["userId"]])
    await db.db.query(
        "UPDATE follows SET created_at = now() - interval '2 hours' WHERE follower_user_id = $1 AND followed_user_id = $2",
        [zed["userId"], maya["userId"]],
    )
    await db.db.query(
        "UPDATE follows SET created_at = now() - interval '1 hour' WHERE follower_user_id = $1 AND followed_user_id = $2",
        [amy["userId"], maya["userId"]],
    )
    found = await api.get(f"{FOLLOWS}/followers", headers=await on_the_phone(maya))
    assert found.status_code == 200, found.text[:200]
    names = [p["name"] for p in found.json()["items"]]
    assert names == ["Zed Late", "Amy Early", "Aaron Old"], names
