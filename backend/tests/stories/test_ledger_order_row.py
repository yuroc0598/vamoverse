import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def test_family_order_is_one_pending_row_with_the_sum(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Kid One", 2015)
    second = await world.junior(parent, "Kid Two", 2016)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    made = await api.post(
        "/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [first["id"], second["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:200]
    ledger = await api.get("/v1/money/ledger", headers=await on_the_phone(parent))
    assert ledger.status_code == 200, ledger.text[:200]
    rows = ledger.json()["pending"]
    assert len(rows) == 1
    assert rows[0]["amountCents"] == -8000
