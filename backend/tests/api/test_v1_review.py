from uuid import uuid4

import httpx

from tests import world
from tests.api.people import on_the_phone, refusal

COURTS = "/v1/coach/courts"


async def test_same_key_with_different_query_is_not_a_replay(api: httpx.AsyncClient) -> None:
    key = {"Idempotency-Key": uuid4().hex}
    coach = {**await on_the_phone(await world.coach()), **key}
    first = await api.post(COURTS, headers=coach, json={"name": "Center"})
    assert first.status_code == 201
    second = await api.post(f"{COURTS}?from=elsewhere", headers=coach, json={"name": "Center"})
    assert refusal(second) == (409, "conflict", "key_reused")
    assert len((await api.get(COURTS, headers=coach)).json()["items"]) == 1
