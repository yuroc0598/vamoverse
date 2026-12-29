import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def test_mixed_method_order_splits_by_method(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash", "venmo"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "KidA One", 2015)
    second = await world.junior(parent, "KidB Two", 2016)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    mine = await on_the_phone(parent)
    made = await api.post("/v1/bookings", headers=mine, json={"sessionId": session["id"], "playerIds": [first["id"], second["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    one, _ = made.json()["bookings"]
    changed = await api.put(f"/v1/bookings/{one['id']}/pay-method", headers=mine, json={"method": "venmo"})
    assert changed.status_code == 200, changed.text[:200]
    ledger = await api.get("/v1/money/ledger", headers=mine)
    assert ledger.status_code == 200, ledger.text[:200]
    body = ledger.json()
    assert sorted((r["state"], r["amountCents"], r["method"]) for r in body["pending"]) == [("due", -4000, "cash"), ("due", -4000, "venmo")]
    assert body["pendingIncomplete"] is False
