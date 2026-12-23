from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

BOOKINGS = "/v1/bookings"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def test_player_books_and_cancels(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    person = await world.player()
    mine, theirs = await on_the_phone(person), await on_the_phone(teacher)
    lesson = await world.lesson(teacher)
    made = await api.post(BOOKINGS, headers=_new(mine), json={"sessionId": await _session_id(lesson["offering"]["id"])})
    assert made.status_code == 201
    booking_id = made.json()["booking"]["id"]
    listed = (await api.get(BOOKINGS, headers=mine)).json()
    assert [row["id"] for row in listed["items"]] == [booking_id]
    seen = (await api.get(f"{BOOKINGS}/{booking_id}", headers=mine)).json()
    assert (seen["booking"]["id"], seen["booking"]["status"]) == (booking_id, "confirmed")
    cancelled = await api.post(f"{BOOKINGS}/{booking_id}/cancel", headers=_new(mine), json={})
    assert (cancelled.status_code, cancelled.json()["booking"]["status"]) == (200, "cancelled")
    assert (await api.get(BOOKINGS, headers=mine)).json()["items"] == []
    nobody = await api.get(BOOKINGS)
    assert (nobody.status_code, nobody.json()["error"]["code"]) == (401, "unauthorized")
    stranger = await api.get(f"{BOOKINGS}/{booking_id}", headers=theirs)
    assert (stranger.status_code, stranger.json()["booking"]["id"]) == (200, booking_id)
