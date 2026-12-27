from __future__ import annotations

from app.core import db
from app.core.ids import new_id
from app.domains.bookings.service import next_with_coaches as next_svc
from app.domains.events.service.family import register_family
from app.domains.events.signup_schemas import NewRegistration
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def test_next_with_coaches_names_next_session_child_and_packs_left(database: db.Db) -> None:
    first = await world.coach("Alex Rivera")
    second = await world.coach("Sam Lee")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = ANY($1)", [[first["providerId"], second["providerId"]]])
    parent = await world.player("Dave Kim")
    assert first["providerId"] is not None
    assert second["providerId"] is not None
    group = await world.lesson(first, audience="all", capacity=10, startDate=world.in_days(5))
    session_id = await _session_id(group["offering"]["id"])
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2017)
    for junior in (noah, leo):
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    await world.booked(parent, session_id, playerIds=[noah["id"]])
    camp = await world.camp(first, audience="all")
    wish = NewRegistration.model_validate({"optionId": camp["options"][0]["id"], "playerId": leo["id"], "photoConsent": True})
    await register_family(db.db, parent, camp["event"]["id"], wish, new_id("ord"), None)
    package_id = new_id("pkg")
    await db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds) VALUES ($1, $2, 'Ten pack', 10, 10000, '{private}')",
        [package_id, first["providerId"]],
    )
    await db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, credits_used, status)"
        " VALUES ($1, $2, $3, $4, '{private}', 10, 4, 'active')",
        [new_id("pp"), package_id, first["providerId"], parent["userId"]],
    )

    seen = await next_svc.next_with_coaches(db.db, parent["userId"], [first["providerId"], second["providerId"], "prv_missing"])
    assert [s["providerId"] for s in seen] == [first["providerId"], second["providerId"], "prv_missing"]
    next_one = seen[0]["nextSession"]
    assert next_one is not None
    assert (next_one["ref"], next_one["kind"], next_one["title"]) == ("day", "camp", "Summer Camp")
    assert (next_one["playerId"], next_one["playerName"]) == (leo["id"], "Leo Kim")
    assert [(p["label"], p["left"], p["of"]) for p in seen[0]["prepaid"]] == [("Private lessons", 6, 10)]
    assert seen[1] == {"providerId": second["providerId"], "nextSession": None, "prepaid": []}
    assert seen[2] == {"providerId": "prv_missing", "nextSession": None, "prepaid": []}
    assert await next_svc.next_with_coaches(db.db, parent["userId"], []) == []
