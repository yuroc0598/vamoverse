from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.schedule.schemas import UpdateSession
from app.domains.schedule.service.session_edit import preview_session_update
from tests import world


async def _preview_teacher(database: db.Db, name: str) -> Any:
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"], "acct_test_w1_" + "".join(ch for ch in name.lower().replace(" ", "") if ch.isalnum())],
    )
    return teacher


async def test_capacity_preview_names_the_new_price(database: db.Db) -> None:
    teacher = await _preview_teacher(database, "Preview Pam")
    group = await world.lesson(teacher, capacity=1, priceCents=6500, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")
    await world.booked(await world.player("Kate Key"), session["id"], method="venmo")
    await world.booked(await world.player("Maya Key"), session["id"], method="venmo")
    assert teacher["providerId"] is not None
    preview = await preview_session_update(db.db, teacher["providerId"], session["id"], UpdateSession.model_validate({"capacity": 3}))
    assert preview["names"] == ["Kate Key", "Maya Key"]
    assert preview["text"] == "Kate Key and Maya Key are on the waitlist and will get these spots for $65."


async def test_capacity_preview_uses_the_current_price(database: db.Db) -> None:
    teacher = await _preview_teacher(database, "Preview Paul")
    group = await world.lesson(teacher, capacity=1, priceCents=4500, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")
    await world.booked(await world.player("Kate Key"), session["id"], method="venmo")
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [session["id"]])
    assert teacher["providerId"] is not None
    preview = await preview_session_update(db.db, teacher["providerId"], session["id"], UpdateSession.model_validate({"capacity": 2}))
    assert preview["text"] == "Kate Key is on the waitlist and will get this spot for $65."
