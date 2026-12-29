from app.core import db, ids
from app.domains.availability.repo import write as repo
from tests import world


async def test_legacy_hour_rules_keep_their_lookup_and_get_ids(database: db.Db) -> None:
    coach = await world.coach()
    provider = coach["providerId"]
    assert provider is not None
    await db.db.query("INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 1, '09:00', '10:00')", [provider])
    found = await repo.hour_rule_by_legacy(db.db, provider, 1, "09:00")
    assert found is not None and found["id"] is None and found["startTime"] == "09:00"
    assert await repo.hour_rule_by_legacy(db.db, provider, 2, "09:00") is None
    rule_id = ids.new_id("avr")
    await repo.assign_hour_id(db.db, provider, 1, rule_id, "09:00")
    again = await repo.hour_rule_by_legacy(db.db, provider, 1, "09:00")
    assert again is not None and again["id"] == rule_id
