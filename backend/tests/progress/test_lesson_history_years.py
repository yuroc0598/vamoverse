from __future__ import annotations

from datetime import UTC, datetime

from app.core import db
from app.domains.progress.service import lessons as lessons_svc
from tests import world
from tests.busy_world import bulk


async def test_history_shows_year_only_for_other_years(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, kind="group", capacity=10, priceCents=0, audience="adults")
    await db.db.query("UPDATE offerings SET timezone = 'UTC' WHERE id = $1", [group["offering"]["id"]])
    evening = await world.lesson(teacher, kind="group", capacity=10, priceCents=0, audience="adults", title="Evening Group")
    await db.db.query("UPDATE offerings SET timezone = 'America/New_York' WHERE id = $1", [evening["offering"]["id"]])
    player = await world.player("Maya Chen")
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
    sessions = [
        ("ses_yr1", group["offering"]["id"], "2025-12-03T16:00:00+00:00", "2025-12-03T17:00:00+00:00"),
        ("ses_yr2", group["offering"]["id"], "2026-12-10T16:00:00+00:00", "2026-12-10T17:00:00+00:00"),
        ("ses_yr3", evening["offering"]["id"], "2025-12-31T23:00:00+00:00", "2026-01-01T00:00:00+00:00"),
    ]
    await bulk(
        database,
        "sessions",
        [
            {
                "id": sid,
                "offering_id": oid,
                "provider_id": teacher["providerId"],
                "starts_at": starts,
                "ends_at": ends,
                "capacity": 10,
                "price_cents": 0,
                "status": "scheduled",
            }
            for sid, oid, starts, ends in sessions
        ],
    )
    await bulk(
        database,
        "bookings",
        [
            {
                "id": f"bkn_yr{n}",
                "session_id": sid,
                "offering_id": oid,
                "provider_id": teacher["providerId"],
                "player_id": mine["id"],
                "player_name": "Maya Chen",
                "booked_by_user_id": player["userId"],
                "status": "attended",
                "payment_rule": "free",
                "price_cents": 0,
                "payment_status": "none",
            }
            for n, (sid, oid, _, _) in enumerate(sessions)
        ],
    )
    viewer = {"userId": player["userId"], "providerId": None}
    new_year = datetime(2026, 1, 1, 6, 0, tzinfo=UTC)
    rows = await lessons_svc.learner_lesson_history(database, viewer, mine["id"], new_year)
    by_session = {r["sessionId"]: r["dateText"] for r in rows}
    assert by_session == {"ses_yr1": "Dec 3, 2025", "ses_yr3": "Dec 31, 2025"}
    year_end = datetime(2026, 12, 24, 12, 0, tzinfo=UTC)
    rows = await lessons_svc.learner_lesson_history(database, viewer, mine["id"], year_end)
    by_session = {r["sessionId"]: r["dateText"] for r in rows}
    assert by_session == {"ses_yr1": "Dec 3, 2025", "ses_yr2": "Dec 10", "ses_yr3": "Dec 31, 2025"}
