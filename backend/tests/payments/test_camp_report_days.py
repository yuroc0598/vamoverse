from __future__ import annotations

from app.core import db
from app.domains.payments.service.order_status import pending_groups
from tests import world


async def _reported_camp(database: db.Db) -> tuple[str, str, str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    kid = await world.junior(parent, "Noah", 2016)
    camp = await world.camp(teacher, title="Paid Camp", audience="all", methods=["venmo"], options=[{"label": "Whole camp", "priceCents": 9000}])
    event_id = camp["event"]["id"]
    await world.registered(parent, camp, playerId=kid["id"])
    [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY created_at, id LIMIT 1", [event_id])
    await db.db.query(
        "UPDATE event_registrations SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 9000 WHERE id = $1",
        [reg["id"]],
    )
    return teacher["userId"], teacher["providerId"], event_id


async def _got_it_confirm(db: db.Db, user_id: str, provider_id: str) -> str:
    result = await pending_groups(db, {"userId": user_id, "providerId": provider_id}, None, early=True)
    confirms = [a.get("confirm") for g in result["groups"] for a in g["actions"] if a.get("confirm")]
    assert confirms
    return confirms[0]


async def test_camp_report_keeps_its_days_after_a_day_is_cancelled(database: db.Db) -> None:
    user_id, provider_id, event_id = await _reported_camp(database)
    before = await _got_it_confirm(db.db, user_id, provider_id)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) >= 2
    await db.db.query("UPDATE event_days SET status = 'cancelled', cancel_reason = 'Sick' WHERE id = $1", [days[1]["id"]])
    after = await _got_it_confirm(db.db, user_id, provider_id)
    assert after == before
