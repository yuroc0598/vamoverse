from app.core import db
from app.domains.bookings.service.attendance import complete_sessions
from app.jobs import JOBS
from tests import world


async def test_completes_other_sessions_when_one_fails_in_a_stable_order(database: db.Db) -> None:
    coach = await world.coach()
    bad_lesson = await world.lesson(coach, title="Bad")
    good_lesson = await world.lesson(coach, title="Good", startTime="08:00")
    [bad] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [bad_lesson["offering"]["id"]])
    [good] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [good_lesson["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '6 hours', ends_at = now() - interval '5 hours' WHERE id = $1", [bad["id"]])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '5 hours', ends_at = now() - interval '4 hours' WHERE id = $1", [good["id"]])
    await db.db.query("CREATE FUNCTION fail_one() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'corrupt'; END $$ LANGUAGE plpgsql")
    try:
        await db.db.query(f"CREATE TRIGGER fail_one BEFORE UPDATE ON sessions FOR EACH ROW WHEN (OLD.id = '{bad['id']}') EXECUTE FUNCTION fail_one()")
        await complete_sessions(db.db)
    finally:
        await db.db.query("DROP TRIGGER IF EXISTS fail_one ON sessions")
        await db.db.query("DROP FUNCTION IF EXISTS fail_one()")
    assert await db.db.query("SELECT id, status FROM sessions WHERE id IN ($1, $2) ORDER BY status", [bad["id"], good["id"]]) == [
        {"id": good["id"], "status": "completed"},
        {"id": bad["id"], "status": "scheduled"},
    ]


async def test_keeps_running_the_remaining_steps_when_one_step_fails(database: db.Db) -> None:
    await db.db.query("CREATE FUNCTION fail_one() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'corrupt'; END $$ LANGUAGE plpgsql")
    try:
        coach = await world.coach()
        lesson = await world.lesson(coach)
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
        await db.db.query("UPDATE sessions SET starts_at = now() - interval '6 hours', ends_at = now() - interval '5 hours' WHERE id = $1", [session["id"]])
        await db.db.query("CREATE TRIGGER fail_one BEFORE UPDATE ON sessions FOR EACH ROW EXECUTE FUNCTION fail_one()")
        result = await JOBS["hourly"]()
    finally:
        await db.db.query("DROP TRIGGER IF EXISTS fail_one ON sessions")
        await db.db.query("DROP FUNCTION IF EXISTS fail_one()")
    assert result["completed"] == 0
    assert "sessionsGenerated" in result
    assert "pruned" in result
