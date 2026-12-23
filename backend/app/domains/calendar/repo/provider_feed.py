FEED_STATUS = """SELECT f.provider, f.first_served_at AS "firstServedAt"
     FROM calendar_provider_feeds f JOIN users u ON u.id = f.user_id
     WHERE f.user_id = $1 AND u.deleted_at IS NULL"""

FIND_OWNER = "SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL FOR SHARE"

UPSERT_FEED = """INSERT INTO calendar_provider_feeds (user_id, provider) VALUES ($1, $2)
       ON CONFLICT (user_id, provider) DO UPDATE SET provider = EXCLUDED.provider
       RETURNING token, first_served_at AS "firstServedAt"
"""

DELETE_FEED = "DELETE FROM calendar_provider_feeds WHERE user_id = $1 AND provider = $2"

FIND_BY_HASH = """SELECT f.user_id AS "userId"
     FROM calendar_provider_feeds f JOIN users u ON u.id = f.user_id
     WHERE f.token_hash = $1 AND u.deleted_at IS NULL"""

MARK_SERVED = """UPDATE calendar_provider_feeds f SET first_served_at = COALESCE(f.first_served_at, clock_timestamp())
     FROM users u WHERE f.token_hash = $1 AND f.user_id = $2 AND u.id = f.user_id AND u.deleted_at IS NULL
     RETURNING 1"""
