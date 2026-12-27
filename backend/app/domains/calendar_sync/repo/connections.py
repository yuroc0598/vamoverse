SELECT_CONNECTIONS = """SELECT c.provider, c.state, c.calendar_name AS "calendarName", c.last_synced_at AS "lastSyncedAt", c.note
     FROM calendar_sync_connections c JOIN users u ON u.id = c.user_id
     WHERE c.user_id = $1 AND u.deleted_at IS NULL"""

SELECT_CONNECTION = """SELECT c.provider, c.state, c.calendar_name AS "calendarName", c.last_synced_at AS "lastSyncedAt", c.note,
       c.calendar_ref AS "calendarRef", c.refresh_token AS "refreshToken", c.sync_cursor AS "cursor"
     FROM calendar_sync_connections c JOIN users u ON u.id = c.user_id
     WHERE c.user_id = $1 AND c.provider = $2 AND u.deleted_at IS NULL"""

SELECT_GRANT = """SELECT g.ticket, g.user_id AS "userId", g.provider, g.expires_at AS "expiresAt"
     FROM calendar_sync_grants g JOIN users u ON u.id = g.user_id
     WHERE g.ticket = $1 AND g.provider = $2 AND u.deleted_at IS NULL"""

DELETE_GRANT = "DELETE FROM calendar_sync_grants WHERE ticket = $1"

CLAIM_GRANT = """DELETE FROM calendar_sync_grants WHERE ticket = $1 AND provider = $2 AND user_id = $3 AND expires_at > $4
     RETURNING ticket"""

UPSERT_CHOOSE = """INSERT INTO calendar_sync_connections (user_id, provider, state) VALUES ($1, $2, 'choose_calendar')
       ON CONFLICT (user_id, provider) DO UPDATE SET state = 'choose_calendar', updated_at = now()"""

DELETE_CONNECTION = "DELETE FROM calendar_sync_connections WHERE user_id = $1 AND provider = $2"

INSERT_STATE = "INSERT INTO calendar_sync_oauth_states (state, user_id, provider, client, code_verifier, expires_at) VALUES ($1, $2, $3, $4, $5, $6)"

SELECT_STATE = """SELECT s.state, s.user_id AS "userId", s.provider, s.client, s.code_verifier AS "codeVerifier", s.expires_at AS "expiresAt"
     FROM calendar_sync_oauth_states s JOIN users u ON u.id = s.user_id
     WHERE s.state = $1 AND u.deleted_at IS NULL"""

DELETE_STATE = "DELETE FROM calendar_sync_oauth_states WHERE state = $1"

INSERT_GRANT = "INSERT INTO calendar_sync_grants (ticket, user_id, provider, expires_at) VALUES ($1, $2, $3, $4)"

UPSERT_TOKENS = """INSERT INTO calendar_sync_connections (user_id, provider, access_token, refresh_token, token_expires_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, provider) DO UPDATE SET access_token = EXCLUDED.access_token,
         refresh_token = COALESCE(EXCLUDED.refresh_token, calendar_sync_connections.refresh_token),
         token_expires_at = EXCLUDED.token_expires_at, updated_at = now()"""

SELECT_TOKENS = """SELECT c.access_token AS "accessToken", c.refresh_token AS "refreshToken", c.token_expires_at AS "tokenExpiresAt"
     FROM calendar_sync_connections c JOIN users u ON u.id = c.user_id
     WHERE c.user_id = $1 AND c.provider = $2 AND u.deleted_at IS NULL"""

SELECT_ALL_TOKENS = """SELECT c.provider, c.access_token AS "accessToken", c.refresh_token AS "refreshToken"
     FROM calendar_sync_connections c
     WHERE c.user_id = $1"""

SET_STATE = "UPDATE calendar_sync_connections SET state = $3, updated_at = now() WHERE user_id = $1 AND provider = $2"

SET_CALENDAR = """UPDATE calendar_sync_connections SET calendar_ref = $3, calendar_name = $4, state = 'connected', note = NULL, updated_at = now(),
       last_synced_at = NULL, sync_cursor = CASE WHEN sync_cursor = ('remove:' || $3)
       OR left(sync_cursor, 8 + char_length($3)) = ('remove:' || $3 || '|') THEN NULL ELSE sync_cursor END
     WHERE user_id = $1 AND provider = $2"""

DELETE_USER_STATES = "DELETE FROM calendar_sync_oauth_states WHERE user_id = $1"

DELETE_USER_GRANTS = "DELETE FROM calendar_sync_grants WHERE user_id = $1"

DELETE_USER_CONNECTIONS = "DELETE FROM calendar_sync_connections WHERE user_id = $1"
