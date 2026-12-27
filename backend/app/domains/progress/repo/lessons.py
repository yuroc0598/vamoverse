from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.domains.progress.types import HistoryLessonRow, LessonRow, PlayerContact, RosterRow

from app.core.db import Db, maybe_one
from app.domains.accounts.repo.players import coach_photo_part_sql
from app.domains.schedule.repo.places import SESSION_PLACE

PARTICIPANT_SQL = "('attended','confirmed','no_show')"

OPEN_MONEY = (
    'COALESCE(b.balance_due_cents, b.price_cents) AS "openCents",'
    ' CASE WHEN b.sent_at IS NOT NULL THEN GREATEST(0, COALESCE(b.sent_cents, 0) - COALESCE(b.sent_back_cents, 0)) ELSE 0 END AS "sentCents"'
)

HISTORY_LIMIT = 50

RECAP_SCAN = 600


def lesson_sql(lock: str) -> str:
    return f"""
  SELECT s.id AS "sessionId", s.offering_id AS "offeringId", s.provider_id AS "providerId", pr.user_id AS "providerUserId", o.kind, o.title, o.timezone, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status,
    s.court_status AS "courtStatus", {SESSION_PLACE} AS "courtName",
    b.id AS "bookingId", b.status AS "bookingStatus", b.payment_status AS "paymentStatus", b.pay_method AS "payMethod", b.player_id AS "playerId", b.player_name AS "playerName",
    b.sent_method AS "sentMethod", b.sent_at AS "sentAt", {OPEN_MONEY},
    p.user_id AS "playerUserId", p.guardian_user_id AS "guardianUserId", g.display_name AS "guardianName", COALESCE(p.guardian_user_id, p.user_id) AS "contactUserId", p.removed_at IS NOT NULL AS removed
  FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
  JOIN bookings b ON b.session_id = s.id AND b.player_id = $2 AND b.status IN {PARTICIPANT_SQL}
  LEFT JOIN players p ON p.id = b.player_id LEFT JOIN users g ON g.id = p.guardian_user_id
  WHERE s.id = $1
  ORDER BY CASE b.status WHEN 'attended' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END, b.id
  LIMIT 1 {lock}"""


def person_block_sql(coach: str, contact: str, provider: str) -> str:
    return (
        "(EXISTS (SELECT 1 FROM provider_blocks WHERE provider_id = "
        + provider
        + " AND user_id = "
        + contact
        + ")"
        + " OR EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = "
        + coach
        + " AND ub.blocked_user_id = "
        + contact
        + ")"
        + " OR (ub.blocker_user_id = "
        + contact
        + " AND ub.blocked_user_id = "
        + coach
        + ")))"
    )


def history_sql(where: str) -> str:
    return f"""
  SELECT s.id AS "sessionId", b.player_id AS "playerId", o.title, o.kind, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,
    b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",
    EXISTS (SELECT 1 FROM lesson_notes n WHERE n.session_id = s.id AND n.player_id = b.player_id) AS "hasRecap",
    (SELECT left(n.note, {RECAP_SCAN}) FROM lesson_notes n WHERE n.session_id = s.id AND n.player_id = b.player_id) AS "recapNote",
    {coach_photo_part_sql("s.provider_id", "p")} AS "photoUrl"  FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id JOIN players p ON p.id = b.player_id JOIN providers pr ON pr.id = s.provider_id
  WHERE b.player_id = $1 AND b.status IN {PARTICIPANT_SQL} AND s.status <> 'cancelled' AND s.ends_at <= $2 AND p.removed_at IS NULL
    AND NOT {person_block_sql("pr.user_id", "COALESCE(p.guardian_user_id, p.user_id)", "s.provider_id")} AND {where}
  ORDER BY s.starts_at DESC, s.id LIMIT {HISTORY_LIMIT}"""


async def load_lesson(db: Db, session_id: str, player_id: str, lock: str = "") -> LessonRow | None:
    return await maybe_one(db, lesson_sql(lock), [session_id, player_id])


async def person_blocked(db: Db, provider_id: str, coach_user_id: str, contact_user_id: str) -> bool:
    return await maybe_one(db, f"SELECT 1 WHERE {person_block_sql('$2', '$3', '$1')}", [provider_id, coach_user_id, contact_user_id]) is not None


async def lesson_note(db: Db, session_id: str, player_id: str) -> str | None:
    row = await maybe_one(db, "SELECT note FROM lesson_notes WHERE session_id = $1 AND player_id = $2", [session_id, player_id])
    return row["note"] if row else None


async def delete_lesson_note(db: Db, session_id: str, player_id: str) -> None:
    await db.query("DELETE FROM lesson_notes WHERE session_id = $1 AND player_id = $2", [session_id, player_id])


async def upsert_lesson_note(db: Db, session_id: str, player_id: str, provider_id: str, note: str) -> None:
    await db.query(
        """INSERT INTO lesson_notes (session_id, player_id, provider_id, note, updated_at) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (session_id, player_id) DO UPDATE SET note = EXCLUDED.note, updated_at = now() WHERE lesson_notes.note IS DISTINCT FROM EXCLUDED.note""",
        [session_id, player_id, provider_id, note],
    )


async def coach_photo(db: Db, player_id: str, provider_id: str) -> str | None:
    row = await maybe_one(db, f"SELECT {coach_photo_part_sql('$2', 'p')} AS photo FROM players p WHERE p.id = $1", [player_id, provider_id])
    return row["photo"] if row else None


async def own_photo(db: Db, player_id: str) -> str | None:
    row = await maybe_one(
        db,
        "SELECT COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) AS photo FROM players p WHERE p.id = $1",
        [player_id],
    )
    return row["photo"] if row else None


async def lesson_roster(db: Db, session_id: str, coach_user_id: str, provider_id: str, viewer_user_id: str, role: str) -> list[RosterRow]:
    if role == "coach":
        photo = f'{coach_photo_part_sql("$3", "p")} AS "photoUrl"'
        params = [session_id, coach_user_id, provider_id]
    else:
        photo = """CASE WHEN p.user_id = $4 OR p.guardian_user_id = $4
       THEN COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) END AS "photoUrl"
"""
        params = [session_id, coach_user_id, provider_id, viewer_user_id]
    return await db.query(
        f"""SELECT b.id AS "bookingId", b.player_id AS "playerId", b.player_name AS name, g.display_name AS "guardianName", b.status AS attendance, b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",
     b.sent_method AS "sentMethod", b.sent_at AS "sentAt", {OPEN_MONEY}, {photo}
     FROM bookings b JOIN players p ON p.id = b.player_id LEFT JOIN users g ON g.id = p.guardian_user_id
     WHERE b.session_id = $1 AND b.status IN {PARTICIPANT_SQL} AND p.removed_at IS NULL
       AND NOT {person_block_sql("$2", "COALESCE(p.guardian_user_id, p.user_id)", "$3")}
     ORDER BY CASE b.status WHEN 'attended' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END, b.created_at, b.id""",
        params,
    )


async def player_contact(db: Db, player_id: str) -> PlayerContact | None:
    return await maybe_one(
        db,
        'SELECT user_id AS "userId", guardian_user_id AS "guardianUserId", removed_at IS NOT NULL AS removed FROM players WHERE id = $1',
        [player_id],
    )


async def history(db: Db, where: str, player_id: str, now: object, extra: list[str | list[str]]) -> list[HistoryLessonRow]:
    return await db.query(history_sql(where), [player_id, now, *extra])
