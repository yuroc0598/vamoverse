from typing import Any

from app.core.db import Db, maybe_one
from app.domains.events.repo.coverage import reg_days_sql
from app.shared.wording import SKILLS

SKILL_ORDER_SQL = "array_position(ARRAY['" + "','".join(SKILLS) + "'], skill)"

LIVE_BOOKING_SQL = "('held','invited','requested','confirmed','waitlisted','offered','attended')"

EFFECTIVE_FOCUS_SQL = """SELECT s.id AS "sessionId", COALESCE(CASE WHEN fs.session_id IS NOT NULL THEN ARRAY(SELECT skill FROM session_focus f WHERE f.session_id = s.id)
    ELSE ARRAY(SELECT skill FROM offering_focus f WHERE f.offering_id = s.offering_id) END, '{}') AS skills
  FROM sessions s LEFT JOIN session_focus_set fs ON fs.session_id = s.id WHERE s.id = ANY($1::text[])"""


def _counts_sql(include_hitting: bool = False) -> str:
    hitting = (
        "UNION SELECT h.unit, s.skill FROM hitting h CROSS JOIN (SELECT unnest(ARRAY['forehand','backhand','serve','return','volley','footwork','strategy','mental']) AS skill) s\n  "
        if include_hitting
        else ""
    )
    hitting_cte = (
        ", hitting AS (SELECT DISTINCT b.session_id AS unit FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id "
        "WHERE b.player_id = $1 AND o.kind = 'hitting' AND s.status <> 'cancelled' AND (b.status = 'attended' OR (b.status = 'confirmed' AND s.ends_at <= now())))"
        if include_hitting
        else ""
    )
    return f"""WITH lessons AS (
    SELECT DISTINCT b.session_id AS unit, b.id AS booking_id, s.offering_id, fs.session_id IS NOT NULL AS own
    FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
    LEFT JOIN session_focus_set fs ON fs.session_id = s.id
    WHERE b.player_id = $1 AND o.kind <> 'hitting' AND s.status <> 'cancelled'
      AND (b.status = 'attended' OR (b.status = 'confirmed' AND s.ends_at <= now()))
  ){hitting_cte}, worked AS (
    SELECT l.unit, f.skill FROM lessons l JOIN session_focus f ON f.session_id = l.unit WHERE l.own
    UNION SELECT l.unit, f.skill FROM lessons l JOIN offering_focus f ON f.offering_id = l.offering_id WHERE NOT l.own
    UNION SELECT l.unit, t.skill FROM lessons l JOIN booking_skill_tags t ON t.booking_id = l.booking_id
    UNION SELECT d.id, f.skill FROM event_registrations r JOIN event_options o ON o.id = r.option_id
      JOIN event_days d ON d.id = ANY({reg_days_sql("r", "o")}) JOIN events e ON e.id = d.event_id JOIN event_day_focus f ON f.event_day_id = d.id
      WHERE r.player_id = $1 AND r.status = 'confirmed' AND e.kind = 'camp' AND d.status = 'scheduled' AND d.ends_at <= now()
        AND NOT EXISTS (SELECT 1 FROM event_attendance a WHERE a.registration_id = r.id AND a.event_day_id = d.id AND a.status = 'absent')
    {hitting}) SELECT skill, count(*)::int AS n FROM worked GROUP BY skill"""


COUNTS_SQL: str


def __getattr__(name: str) -> str:
    if name == "COUNTS_SQL":
        return _counts_sql()
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


async def effective_focus(db: Db, session_ids: list[str]) -> list[dict[str, Any]]:
    return await db.query(EFFECTIVE_FOCUS_SQL, [session_ids])


async def offering_skills(db: Db, offering_id: str) -> list[str]:
    rows = await db.query("SELECT skill FROM offering_focus WHERE offering_id = $1", [offering_id])
    return [r["skill"] for r in rows]


async def booking_skills(db: Db, booking_id: str) -> list[str]:
    rows = await db.query("SELECT skill FROM booking_skill_tags WHERE booking_id = $1", [booking_id])
    return [r["skill"] for r in rows]


async def session_kind(db: Db, session_id: str, provider_id: str) -> str | None:
    row = await maybe_one(
        db,
        "SELECT o.kind FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1 AND s.provider_id = $2",
        [session_id, provider_id],
    )
    return row["kind"] if row else None


async def mark_session_focus_set(db: Db, session_id: str, user_id: str) -> None:
    await db.query(
        """INSERT INTO session_focus_set (session_id, set_by_user_id, set_at) VALUES ($1, $2, now())
    ON CONFLICT (session_id) DO UPDATE SET set_by_user_id = EXCLUDED.set_by_user_id, set_at = now()""",
        [session_id, user_id],
    )


async def clear_session_focus(db: Db, session_id: str) -> None:
    await db.query("DELETE FROM session_focus WHERE session_id = $1", [session_id])


async def insert_session_focus(db: Db, session_id: str, skills: list[str]) -> None:
    await db.query("INSERT INTO session_focus (session_id, skill) SELECT $1, unnest($2::text[])", [session_id, skills])


async def offering_kind(db: Db, offering_id: str, provider_id: str) -> str | None:
    row = await maybe_one(db, "SELECT kind FROM offerings WHERE id = $1 AND provider_id = $2", [offering_id, provider_id])
    return row["kind"] if row else None


async def started_unset_sessions(db: Db, offering_id: str) -> list[str]:
    rows = await db.query(
        """SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.starts_at <= now() AND NOT EXISTS (SELECT 1 FROM session_focus_set fs WHERE fs.session_id = s.id)""",
        [offering_id],
    )
    return [r["id"] for r in rows]


async def pin_started_sessions(db: Db, session_ids: list[str], user_id: str) -> None:
    await db.query("INSERT INTO session_focus_set (session_id, set_by_user_id) SELECT unnest($1::text[]), $2", [session_ids, user_id])


async def copy_offering_focus_to(db: Db, session_ids: list[str], offering_id: str) -> None:
    await db.query(
        "INSERT INTO session_focus (session_id, skill) SELECT s, f.skill FROM unnest($1::text[]) s CROSS JOIN offering_focus f WHERE f.offering_id = $2",
        [session_ids, offering_id],
    )


async def clear_offering_focus(db: Db, offering_id: str) -> None:
    await db.query("DELETE FROM offering_focus WHERE offering_id = $1", [offering_id])


async def insert_offering_focus(db: Db, offering_id: str, skills: list[str]) -> None:
    await db.query("INSERT INTO offering_focus (offering_id, skill) SELECT $1, unnest($2::text[])", [offering_id, skills])


async def count_future_unset_sessions(db: Db, offering_id: str) -> int:
    row = await maybe_one(
        db,
        """SELECT count(*)::int AS n FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > now()
       AND NOT EXISTS (SELECT 1 FROM session_focus_set fs WHERE fs.session_id = s.id)""",
        [offering_id],
    )
    assert row is not None
    return row["n"]


async def event_day_dates(db: Db, event_id: str) -> list[dict[str, Any]]:
    return await db.query("SELECT id, date::text AS date FROM event_days WHERE event_id = $1", [event_id])


async def clear_day_focus(db: Db, day_id: str) -> None:
    await db.query("DELETE FROM event_day_focus WHERE event_day_id = $1", [day_id])


async def insert_day_focus(db: Db, day_id: str, skills: list[str]) -> None:
    await db.query("INSERT INTO event_day_focus (event_day_id, skill) SELECT $1, unnest($2::text[])", [day_id, skills])


async def booking_offering_kind(db: Db, offering_id: str) -> str:
    row = await maybe_one(db, "SELECT kind FROM offerings WHERE id = $1", [offering_id])
    assert row is not None
    return row["kind"]


async def prune_booking_tags(db: Db, booking_id: str, skills: list[str]) -> None:
    await db.query("DELETE FROM booking_skill_tags WHERE booking_id = $1 AND NOT (skill = ANY($2::text[]))", [booking_id, skills])


async def insert_booking_tags(db: Db, booking_id: str, skills: list[str], user_id: str) -> None:
    await db.query(
        "INSERT INTO booking_skill_tags (booking_id, skill, added_by_user_id) SELECT $1, unnest($2::text[]), $3 ON CONFLICT DO NOTHING",
        [booking_id, skills, user_id],
    )


async def player_removed(db: Db, player_id: str) -> bool:
    return await maybe_one(db, "SELECT 1 FROM players WHERE id = $1 AND removed_at IS NOT NULL", [player_id]) is not None


async def client_active(db: Db, provider_id: str, player_id: str) -> bool:
    return await maybe_one(db, "SELECT 1 FROM clients WHERE provider_id = $1 AND player_id = $2 AND status = 'active'", [provider_id, player_id]) is not None


async def skill_levels(db: Db, player_id: str) -> list[dict[str, Any]]:
    return await db.query(
        """SELECT DISTINCT ON (l.skill) l.skill, l.tier, l.set_by_name AS name, l.set_at AS "setAt", pr.timezone
     FROM skill_levels l LEFT JOIN providers pr ON pr.id = l.set_by_provider_id
     WHERE l.player_id = $1 ORDER BY l.skill, l.set_at DESC, l.id DESC""",
        [player_id],
    )


async def skill_counts(db: Db, player_id: str, include_hitting: bool = False) -> dict[str, int]:
    rows = await db.query(_counts_sql(include_hitting), [player_id])
    return {r["skill"]: r["n"] for r in rows}


async def current_tier(db: Db, player_id: str, skill: str) -> int | None:
    row = await maybe_one(db, "SELECT tier FROM skill_levels WHERE player_id = $1 AND skill = $2 ORDER BY set_at DESC, id DESC LIMIT 1", [player_id, skill])
    return row["tier"] if row else None


async def provider_user_name(db: Db, provider_id: str) -> str:
    row = await maybe_one(db, "SELECT u.display_name AS name FROM providers p JOIN users u ON u.id = p.user_id WHERE p.id = $1", [provider_id])
    assert row is not None
    return row["name"]


async def insert_level(db: Db, level_id: str, player_id: str, skill: str, tier: int, provider_id: str, name: str) -> None:
    await db.query(
        "INSERT INTO skill_levels (id, player_id, skill, tier, set_by_provider_id, set_by_name) VALUES ($1, $2, $3, $4, $5, $6)",
        [level_id, player_id, skill, tier, provider_id, name],
    )


async def day_exists(db: Db, day_id: str, event_id: str) -> bool:
    return bool(await db.query("SELECT 1 FROM event_days WHERE id = $1 AND event_id = $2", [day_id, event_id]))
