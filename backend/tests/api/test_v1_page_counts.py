import httpx

from app.core.db import Db
from tests import world
from tests.api.people import on_the_phone
from tests.busy_world import bulk
from tests.perf import counted


async def _students(database: Db, coach: dict, n: int, tag: str) -> list[dict]:
    users = [{"id": f"usr_q{tag}{i}", "display_name": f"Quinn {tag}{i}", "phone": f"+1425777{tag}{i:03d}"} for i in range(n)]
    await bulk(database, "users", users)
    players = [{"id": f"plr_q{tag}{i}", "user_id": u["id"], "display_name": u["display_name"]} for i, u in enumerate(users)]
    await bulk(database, "players", players)
    await bulk(database, "clients", [{"provider_id": coach["providerId"], "player_id": p["id"], "source": "booking"} for p in players])
    return await database.query('SELECT p.id, p.user_id AS "userId", p.display_name AS name FROM players p WHERE p.id LIKE $1 ORDER BY p.id', [f"plr_q{tag}%"])


async def _bill(database: Db, coach: dict, camp: dict, sessions: list[dict], players: list[dict], tag: str) -> None:
    await bulk(
        database,
        "bookings",
        [
            {
                "id": f"bkn_{tag}{i}",
                "session_id": sessions[i % len(sessions)]["id"],
                "offering_id": sessions[i % len(sessions)]["offering_id"],
                "provider_id": coach["providerId"],
                "player_id": p["id"],
                "player_name": p["name"],
                "booked_by_user_id": p["userId"],
                "status": "confirmed",
                "payment_rule": "pay_after",
                "price_cents": 2500,
                "payment_status": "due",
                "balance_due_cents": 2500,
            }
            for i, p in enumerate(players)
        ],
    )
    await bulk(
        database,
        "event_registrations",
        [
            {
                "id": f"reg_{tag}{i}",
                "event_id": camp["event"]["id"],
                "option_id": camp["options"][0]["id"],
                "provider_id": coach["providerId"],
                "player_id": p["id"],
                "player_name": p["name"],
                "booked_by_user_id": p["userId"],
                "status": "confirmed",
                "payment_rule": "pay_after",
                "price_cents": 30000,
                "payment_status": "due",
                "balance_due_cents": 30000,
                "photo_consent": True,
            }
            for i, p in enumerate(players)
        ],
    )


async def _counts(api: httpx.AsyncClient, headers: dict[str, str], player_id: str) -> dict[str, int]:
    out = {}
    for name, path in (("me", "/v1/me"), ("list", "/v1/coach/clients"), ("page", f"/v1/coach/clients/{player_id}")):
        await api.get(path, headers=headers)
        async with counted() as calls:
            assert (await api.get(path, headers=headers)).status_code == 200, name
        out[name] = len(calls)
    return out


async def test_people_pages_stay_flat_with_students(api: httpx.AsyncClient, database: Db) -> None:
    coach = await world.coach("Quinn Counter")
    headers = await on_the_phone(coach)
    assert coach["providerId"] is not None
    sessions = []
    for n in range(3):
        lesson = await world.lesson(coach, kind="group", capacity=40, priceCents=2500, title=f"Clinic {n}", methods=["cash"], startTime=f"{10 + n}:00")
        [s] = await database.query("SELECT id, offering_id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
        sessions.append({"id": s["id"], "offering_id": s["offering_id"]})
    camp = await world.camp(coach, methods=["cash"], options=[{"label": "Whole camp", "priceCents": 30000}])
    small = await _students(database, coach, 5, "s")
    await _bill(database, coach, camp, sessions, small, "s")
    before = await _counts(api, headers, small[0]["id"])
    big = await _students(database, coach, 95, "b")
    await _bill(database, coach, camp, sessions, big, "b")
    after = await _counts(api, headers, small[0]["id"])
    assert {name: count for name, count in after.items() if count > before[name] + 3} == {}
    assert all(count < 60 for count in {**before, **after}.values())
