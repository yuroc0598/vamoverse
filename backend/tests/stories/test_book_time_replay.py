from uuid import uuid4

import httpx

from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def test_booking_the_same_open_time_twice_returns_the_first_booking(api: httpx.AsyncClient) -> None:
    _teacher, _coach, slug, day = await help.open_coach_availability(api)
    maya = await world.player("Maya Replay")
    mine = await on_the_phone(maya)
    token = (await help.slot(api, slug, day, "09:00", viewer=mine))["slotToken"]
    first = await api.post("/v1/open-times/book", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"})
    assert first.status_code == 201, first.text[:300]
    again = await api.post("/v1/open-times/book", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"})
    assert again.status_code == 201, again.text[:300]
    assert again.json()["booking"]["id"] == first.json()["booking"]["id"]
    assert again.json()["message"] == "Already booked."
