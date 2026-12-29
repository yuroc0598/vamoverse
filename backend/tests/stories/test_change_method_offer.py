import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _order_and_drop(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash", "venmo"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Ava Patel", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    mine = await on_the_phone(parent)
    made = await api.post("/v1/bookings", headers=mine, json={"sessionId": session["id"], "playerIds": [first["id"], second["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    coach = await on_the_phone(teacher)
    dropped = await api.patch(f"/v1/coach/offerings/{group['offering']['id']}", headers=coach, json={"methods": ["venmo"]})
    assert dropped.status_code == 200, dropped.text[:200]
    return teacher, mine


async def test_order_row_offers_no_member_change_method(api: httpx.AsyncClient) -> None:
    _, mine = await _order_and_drop(api)
    ledger = await api.get("/v1/money/ledger", headers=mine)
    assert ledger.status_code == 200, ledger.text[:200]
    rows = ledger.json()["pending"]
    assert len(rows) == 1
    keys = [action["key"] for action in rows[0].get("actions", [])]
    assert "changeMethod" not in keys


async def test_standalone_booking_offers_change_method(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash", "venmo"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    parent = await world.player("Ruth Hall")
    mine = await on_the_phone(parent)
    made = await api.post("/v1/bookings", headers=mine, json={"sessionId": session["id"], "playerIds": [await _self(parent)], "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    coach = await on_the_phone(teacher)
    dropped = await api.patch(f"/v1/coach/offerings/{group['offering']['id']}", headers=coach, json={"methods": ["venmo"]})
    assert dropped.status_code == 200, dropped.text[:200]
    ledger = await api.get("/v1/money/ledger", headers=mine)
    assert ledger.status_code == 200, ledger.text[:200]
    rows = ledger.json()["pending"]
    assert len(rows) == 1
    keys = [action["key"] for action in rows[0].get("actions", [])]
    assert "changeMethod" in keys


async def _self(person: dict) -> str:
    mine = {"id": await people.player_id(person["userId"])}
    return mine["id"]
