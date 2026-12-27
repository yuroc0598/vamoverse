from __future__ import annotations

from app.domains.bookings.repo.owed import pay_deadline_sql
from app.domains.events.repo.coverage import reg_days_sql

ACTOR_PLAYERS = "SELECT id FROM players WHERE (user_id = $1 OR guardian_user_id = $1) AND removed_at IS NULL"

SESSION_FACTS = 'SELECT s.id, o.kind, o.timezone, s.starts_at AS "startsAt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = ANY($1)'

BOOKING_FACTS = (
    'SELECT b.id, b.player_id AS "playerId", b.player_name AS "playerName",'
    f" GREATEST({pay_deadline_sql('make_interval(hours => COALESCE(b.cancel_window_hours, pr.cancel_window_hours))')},"
    ' COALESCE(b.owed_since, b.created_at)) AS "dueAt",'
    ' b.charge_failed_at AS "failedAt", b.pay_method AS method,'
    ' s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.kind, o.timezone'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    " JOIN providers pr ON pr.id = b.provider_id WHERE b.id = ANY($1)"
)

REG_DAYS = reg_days_sql("r", "o")

REG_FACTS = (
    'SELECT r.id, r.player_id AS "playerId", r.player_name AS "playerName", e.kind AS "eventKind", e.timezone,'
    f" (SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY({REG_DAYS}) AND d.status = 'scheduled') AS \"firstAt\","
    f" (SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY({REG_DAYS}) AND d.status = 'scheduled')"
    ' - make_interval(days => e.refund_full_days_before) AS "dueAt",'
    f" ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY({REG_DAYS}) AND d.status = 'scheduled' ORDER BY d.date) AS dates"
    " FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id WHERE r.id = ANY($1)"
)

USER_FACTS = 'SELECT u.id, u.display_name AS "displayName", u.avatar_url AS "avatarUrl", pr.timezone AS "providerTz" FROM users u LEFT JOIN providers pr ON pr.user_id = u.id WHERE u.id = ANY($1)'
