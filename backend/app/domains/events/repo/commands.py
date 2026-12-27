LAST_WAIVER_SQL = "SELECT w.body FROM event_waivers w JOIN events e ON e.id = w.event_id WHERE e.creator_provider_id = $1 ORDER BY w.created_at DESC LIMIT 1"


DEFAULT_COURT_SQL = (
    "SELECT c.id FROM courts c LEFT JOIN offerings o ON o.court_id = c.id AND o.status = 'active' "
    "WHERE c.provider_id = $1 GROUP BY c.id, c.created_at ORDER BY count(o.id) DESC, c.created_at LIMIT 1"
)


PUBLISH_FLIP_SQL = (
    "UPDATE events SET status = 'published', published_at = now(), updated_at = now() WHERE id = $1 AND status = 'draft' "
    'RETURNING title, audience, creator_provider_id AS "providerId"'
)


PUBLISH_WAITING_SQL = (
    'SELECT DISTINCT w.invite_id AS "inviteId", u.id AS "userId" FROM event_phone_invites w '
    "JOIN client_invites i ON i.id = w.invite_id "
    "JOIN users u ON u.phone = i.phone AND u.phone_verified_at IS NOT NULL "
    "WHERE w.event_id = $1 AND w.delivered_at IS NULL"
)


FUTURE_DAY_SQL = "SELECT 1 FROM event_days WHERE event_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz"

PUBLISH_DAY_COUNT = "SELECT count(*)::int AS n FROM event_days WHERE event_id = $1 AND status = 'scheduled'"

PUBLISH_OPTION_COUNT = "SELECT count(*)::int AS n FROM event_options WHERE event_id = $1"
PUBLISH_ZERO_PRICE = "SELECT count(*)::int AS n FROM event_options WHERE event_id = $1 AND price_cents = 0"

PUBLISH_TOP_PRICE = "SELECT max(price_cents)::int AS top FROM event_options WHERE event_id = $1"


DELETE_EVENT_SQL = "DELETE FROM events WHERE id = $1"


LOCK_EVENT_SQL = "SELECT 1 FROM events WHERE id = $1 FOR UPDATE"


INSERT_WAIVER_SQL = (
    "INSERT INTO event_waivers (id, event_id, version, body, created_by_user_id) "
    "SELECT $1, $2, COALESCE(max(version), 0) + 1, $3, $4 FROM event_waivers WHERE event_id = $2 "
    'RETURNING id, version, body, created_at AS "createdAt"'
)


PARTNER_INVITE_SQL = (
    'SELECT r.option_id AS "optionId", o.label AS "optionLabel", r.player_name AS name, '
    'r.partner_registration_id AS "partnerId", r.status '
    "FROM event_registrations r JOIN event_options o ON o.id = r.option_id "
    "WHERE r.partner_invite_code = $1 AND r.event_id = $2"
)


WAITLISTED_BEFORE_SQL = (
    "SELECT id, player_name AS name FROM event_registrations WHERE event_id = $1 AND status = 'waitlisted' ORDER BY waitlisted_at, created_at, id"
)


REGISTRATION_ORDER_LOOKUP_SQL = 'SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1'


REGISTRATION_OPEN_ORDER_LOOKUP_SQL = 'SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1 AND sent_at IS NULL'


ORDER_OWING_SQL = "SELECT 1 FROM event_registrations WHERE order_id = $1 AND status IN ('confirmed','late_cancelled') AND payment_status IN ('due','failed') AND sent_at IS NULL"


PHONE_USER_SQL = "SELECT id FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL"
