from app.core import db
from app.domains.packages.schemas import NewPackage, PackageChanges
from app.domains.packages.service import packages
from tests import world


async def _save(coach: dict, body: dict) -> dict:
    assert coach["providerId"] is not None
    if body.get("id") is not None:
        snake = {"priceCents": "price_cents", "validDays": "valid_days", "durationMinutes": "duration_minutes"}
        dumped = {(snake.get(k, k)): v for k, v in body.items() if k != "id"}
        full = PackageChanges.model_construct(_fields_set=set(dumped), **dumped)
        return await packages.change_package(db.db, coach["providerId"], body["id"], full)
    return await packages.add_package(db.db, coach["providerId"], NewPackage.model_validate(body))


async def test_save_with_empty_id_inserts_empty_id(database: db.Db) -> None:
    coach = await world.coach()
    body = {"id": "", "name": "Holiday private 5-pack", "credits": 5, "priceCents": 40000, "validDays": 180, "durationMinutes": 60, "kinds": ["private"]}
    body = {**body, "active": False}
    out = await _save(coach, body)
    assert out["id"] == ""
    [row] = await db.db.query("SELECT id FROM packages WHERE provider_id = $1", [coach["providerId"]])
    assert row["id"] == ""


async def test_save_round_trip(database: db.Db) -> None:
    coach = await world.coach()
    body = {"name": "Ten pack", "credits": 10, "priceCents": 80000, "validDays": 180, "durationMinutes": 60}
    body = {**body, "kinds": ["hitting", "private"]}
    first = await _save(coach, body)
    assert first["kinds"] == ["private", "hitting"]
    assert first["totalCents"] == first["priceCents"] + first["processingFeeCents"]
    second = await _save(coach, {**body, "id": first["id"], "name": "Ten pack v2"})
    assert second["id"] == first["id"]
    assert second["name"] == "Ten pack v2"
