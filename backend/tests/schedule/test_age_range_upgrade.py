from __future__ import annotations

from app.core import clock, db
from app.migrate import MIGRATIONS, migrate, read_files
from app.shared.age_range import age_range_label
from tests import world

UPGRADE = "0211_age_min_one.sql"
OLD = {
    "All ages, both ends set": (5, 18, "all"),
    "All ages, only the lower end": (5, None, "all"),
    "Five to twelve": (5, 12, "juniors"),
    "Seven and older": (7, 18, "all"),
    "Exactly five": (5, 5, "juniors"),
    "Adults": (18, None, "adults"),
    "Juniors without ages": (None, None, "juniors"),
}


async def _offering(teacher, title: str, low: int | None, high: int | None, audience: str) -> str:
    made = await world.lesson(teacher, title=title, audience=audience, capacity=8, startDate=world.in_days(3))
    await db.db.query("UPDATE offerings SET age_min = $2, age_max = $3, audience = $4 WHERE id = $1", [made["offering"]["id"], low, high, audience])
    return made["offering"]["id"]


async def _ages() -> dict[str, tuple[int | None, int | None, str]]:
    rows = await db.db.query("SELECT title, age_min AS low, age_max AS high, audience FROM offerings")
    return {r["title"]: (r["low"], r["high"], r["audience"]) for r in rows}


async def _upgrade_again() -> list[str]:
    await db.db.query("DELETE FROM schema_migrations WHERE version = $1", [UPGRADE])
    return await migrate(read_files(MIGRATIONS))


async def test_old_all_ages_stays_all_ages_and_every_real_limit_stays(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    for title, (low, high, audience) in OLD.items():
        await _offering(teacher, title, low, high, audience)
    assert await _upgrade_again() == [UPGRADE]
    after = await _ages()
    assert after["All ages, both ends set"] == (None, None, "all")
    assert after["All ages, only the lower end"] == (None, None, "all")
    assert {title: after[title] for title in list(OLD)[2:]} == dict(list(OLD.items())[2:])
    assert [age_range_label(*after[title][:2]) for title in list(OLD)[:4]] == ["All ages", "All ages", "5–12", "7–18+"]


async def test_a_four_year_old_can_still_book_an_old_all_ages_class(database: db.Db) -> None:
    teacher, parent = await world.coach("Alex Rivera"), await world.player("Rosa Diaz")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await _offering(teacher, "Family Tennis", 5, 18, "all")
    await _upgrade_again()
    little = await world.junior(parent, "Mia", clock.now().year - 4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering])
    placed = await world.booked(parent, session["id"], playerIds=[little["id"]])
    assert placed["booking"]["status"] == "confirmed"


async def test_five_and_older_set_after_the_upgrade_is_never_cleared(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await world.lesson(teacher, title="Five and older", audience="all", capacity=8, age_min=5)
    await world.lesson(teacher, title="Five to eighteen", audience="all", capacity=8, age_min=5, age_max=18, startDate=world.in_days(4))
    kept = {"Five and older": (5, None, "all"), "Five to eighteen": (5, 18, "all")}
    assert await _ages() == kept
    assert await migrate(read_files(MIGRATIONS)) == []
    assert await _ages() == kept
    assert age_range_label(5, None) == "5–18+"
