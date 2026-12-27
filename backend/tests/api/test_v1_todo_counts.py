import httpx

from app.core.db import Db
from tests import world
from tests.api.people import on_the_phone
from tests.busy_world import bulk
from tests.perf import counted


async def test_todo_stays_flat_with_thirty_requests(api: httpx.AsyncClient, database: Db) -> None:
    coach = await world.coach("Tara Todo")
    headers = await on_the_phone(coach)
    assert coach["providerId"] is not None
    lesson = await world.lesson(coach, kind="group", capacity=40, priceCents=0, title="Big Clinic", startTime="18:00")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    users = [{"id": f"usr_t{i}", "display_name": f"Tara {i}", "phone": f"+1425999{i:04d}"} for i in range(30)]
    await bulk(database, "users", users)
    players = [{"id": f"plr_t{i}", "user_id": u["id"], "display_name": u["display_name"]} for i, u in enumerate(users)]
    await bulk(database, "players", players)
    await bulk(
        database,
        "bookings",
        [
            {
                "id": f"bkn_t{i}",
                "session_id": session["id"],
                "offering_id": lesson["offering"]["id"],
                "provider_id": coach["providerId"],
                "player_id": f"plr_t{i}",
                "player_name": f"Tara {i}",
                "booked_by_user_id": f"usr_t{i}",
                "status": "requested",
                "payment_rule": "free",
                "price_cents": 0,
                "payment_status": "none",
            }
            for i in range(30)
        ],
    )
    first = (await api.get("/v1/todo", headers=headers)).json()
    cards = first.get("cards", first.get("items", []))
    assert len(cards) == 30
    async with counted() as calls:
        answer = await api.get("/v1/todo", headers=headers)
    assert answer.status_code == 200
    assert len(calls) <= 26
