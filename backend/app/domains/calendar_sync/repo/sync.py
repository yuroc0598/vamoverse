DUE_CONNECTIONS = """SELECT c.user_id AS "userId", c.provider
     FROM calendar_sync_connections c JOIN users u ON u.id = c.user_id
     WHERE c.state = 'connected' AND c.calendar_ref IS NOT NULL AND c.refresh_token IS NOT NULL
       AND (c.sync_locked_until IS NULL OR c.sync_locked_until < $1) AND u.deleted_at IS NULL AND (c.sync_cursor IS NULL OR left(c.sync_cursor, 7) <> 'remove:')
     LIMIT 50"""

USER_CONNECTIONS = """SELECT c.provider
     FROM calendar_sync_connections c JOIN users u ON u.id = c.user_id
     WHERE c.user_id = $1 AND c.state = 'connected' AND c.calendar_ref IS NOT NULL AND c.refresh_token IS NOT NULL AND u.deleted_at IS NULL"""

TAKE_LEASE = """UPDATE calendar_sync_connections SET sync_locked_until = $3, updated_at = now()
     WHERE user_id = $1 AND provider = $2 AND state = 'connected' AND (sync_locked_until IS NULL OR sync_locked_until < $4)
     RETURNING user_id"""

RELEASE_OK = """UPDATE calendar_sync_connections SET sync_locked_until = NULL, last_synced_at = $4, updated_at = now()
     WHERE user_id = $1 AND provider = $2 AND sync_locked_until = $3"""

RELEASE = """UPDATE calendar_sync_connections SET sync_locked_until = NULL, updated_at = now()
     WHERE user_id = $1 AND provider = $2 AND sync_locked_until = $3"""

SELECT_TARGET = """SELECT c.calendar_ref AS "calendarRef", c.calendar_name AS "calendarName", c.sync_cursor AS "cursor"
     FROM calendar_sync_connections c JOIN users u ON u.id = c.user_id
     WHERE c.user_id = $1 AND c.provider = $2 AND u.deleted_at IS NULL"""

SELECT_EVENTS = """SELECT item_uid AS "itemUid", provider_event_id AS "providerEventId", sync_hash AS "syncHash"
     FROM calendar_sync_events WHERE user_id = $1 AND provider = $2"""

UPSERT_EVENT = """INSERT INTO calendar_sync_events (user_id, provider, item_uid, provider_event_id, sync_hash) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, provider, item_uid) DO UPDATE SET provider_event_id = EXCLUDED.provider_event_id, sync_hash = EXCLUDED.sync_hash, updated_at = now()"""

DELETE_EVENT = "DELETE FROM calendar_sync_events WHERE user_id = $1 AND provider = $2 AND item_uid = $3"

DELETE_ALL_EVENTS = "DELETE FROM calendar_sync_events WHERE user_id = $1 AND provider = $2"

MARKED_CONNECTIONS = """SELECT c.user_id AS "userId", c.provider, c.sync_cursor AS "cursor"
     FROM calendar_sync_connections c JOIN users u ON u.id = c.user_id
     WHERE left(c.sync_cursor, 7) = 'remove:' AND (c.sync_locked_until IS NULL OR c.sync_locked_until < $1) AND u.deleted_at IS NULL
     LIMIT 50"""

MARK_REMOVE = "UPDATE calendar_sync_connections SET sync_cursor = $3, updated_at = now() WHERE user_id = $1 AND provider = $2"

UNMARK = "UPDATE calendar_sync_connections SET sync_cursor = NULL, updated_at = now() WHERE user_id = $1 AND provider = $2 AND sync_cursor = $3"

GROUP_BOOKINGS = """SELECT b.id, b.session_id AS "sessionId", b.player_name AS player, p.created_at AS "playerCreatedAt", p.id AS "playerId",
       (p.user_id = $1) AS self, u.display_name AS coach, o.title AS offering
     FROM bookings b JOIN players p ON p.id = b.player_id JOIN offerings o ON o.id = b.offering_id
       JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     WHERE b.id = ANY($2)"""

GROUP_TEACHING = """SELECT s.id AS "sessionId", o.kind AS kind,
       COALESCE(array_agg(b.player_name ORDER BY b.player_name) FILTER (WHERE b.status IN ('confirmed', 'attended', 'held', 'offered', 'invited')), '{}') AS students
     FROM sessions s LEFT JOIN offerings o ON o.id = s.offering_id LEFT JOIN bookings b ON b.session_id = s.id WHERE s.id = ANY($1) GROUP BY s.id, o.kind"""

GROUP_SIGNUPS = """SELECT r.id, r.player_name AS player, p.created_at AS "playerCreatedAt", p.id AS "playerId", (p.user_id = $1) AS self
     FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE r.id = ANY($2)"""

GROUP_DAYS = """SELECT d.id AS "dayId", e.id AS "eventId", e.title,
       (SELECT count(*) FROM event_days x WHERE x.event_id = d.event_id)::int AS "dayCount",
       (SELECT count(*) FROM event_days x WHERE x.event_id = d.event_id AND x.date <= d.date)::int AS "dayNumber"
     FROM event_days d JOIN events e ON e.id = d.event_id WHERE d.id = ANY($1)"""
