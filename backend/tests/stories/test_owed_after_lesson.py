import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def test_unpaid_cash_is_owed_only_after_the_lesson(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id, starts_at AS starts FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:200]

    async def owed() -> int:
        listed = await api.get("/v1/coach/clients", headers=await on_the_phone(teacher))
        assert listed.status_code == 200, listed.text[:200]
        rows = [c for c in listed.json()["items"] if c["playerId"] == junior["id"]]
        assert len(rows) == 1
        return rows[0]["owedCents"]

    assert await owed() == 0
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    assert await owed() == 4000
