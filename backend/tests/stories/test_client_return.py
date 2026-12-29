from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def test_removed_student_back_on_book_or_accept(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(
        teacher, title="Adult Clinic", capacity=4, priceCents=3000, methods=["cash"], audience="all", startDate=world.in_days(5), startTime="17:00"
    )
    sam, _ = await people.player("Sam Park")
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [await people.player_id(sam["userId"])])

    async def status() -> str:
        [row] = await database.query("SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2", [teacher["providerId"], sam["playerId"]])
        return row["status"]

    async def remove() -> None:
        player_id = await people.player_id(sam["userId"])
        response = await api.patch(f"/v1/coach/clients/{player_id}", headers=thead, json={"status": "archived"}, timeout=120.0)
        assert response.status_code in (200, 204), response.text[:300]

    booked = await api.post("/v1/bookings", headers=await on_the_phone(sam), json={"sessionId": session_id, "method": "cash"}, timeout=120.0)
    assert booked.status_code == 201, booked.text[:300]
    await remove()
    made = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(10),
            "startTime": "08:00",
            "durationMinutes": 60,
            "holidays": "keep",
            "forPlayerId": sam["playerId"],
        },
        timeout=120.0,
    )
    assert made.status_code == 201, made.text[:300]
    assert await status() == "archived"
    extra = await people.series(teacher, title="Extra", capacity=4, priceCents=0, methods=[], audience="all", startDate=world.in_days(11), startTime="08:00")
    added = await api.post(
        f"/v1/coach/sessions/{extra}/players",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"playerId": sam["playerId"]},
        timeout=120.0,
    )
    assert added.status_code == 201, added.text[:300]
    assert await status() == "active"
    await remove()
    accepted = await api.post(
        f"/v1/bookings/{made.json()['booking']['id']}/accept-invite",
        headers={**keyed(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex},
        json={"method": "cash"},
        timeout=120.0,
    )
    assert accepted.status_code == 200, accepted.text[:300]
    assert await status() == "active"
