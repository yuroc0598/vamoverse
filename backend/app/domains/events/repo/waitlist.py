from app.domains.events.repo.events import REG_SEAT_SQL
from app.domains.events.repo.registration_records import ROW_COLUMNS

WAITLIST_PROMOTE = (
    f"SELECT {ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id\n"
    "     WHERE r.event_id = $1 AND r.status = 'waitlisted'\n"
    "       AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = $2 AND pb.user_id = r.booked_by_user_id)\n"
    "     ORDER BY r.waitlisted_at, r.created_at, r.id FOR UPDATE OF r"
)

GIVE_CARD_UPDATE = "UPDATE event_registrations SET status = 'offered', price_cents = $2, offer_expires_at = $3, updated_at = now() WHERE id = $1"

GIVE_CONFIRM_UPDATE = "UPDATE event_registrations SET status = 'confirmed', price_cents = $2, updated_at = now() WHERE id = $1"

PLAYER_USER = 'SELECT user_id AS "userId" FROM players WHERE id = $1'

ADMIT_OPTION = (
    f'SELECT o.capacity, o.day_ids AS "dayIds", (SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status IN {REG_SEAT_SQL})::int AS taken\n'
    "     FROM event_options o WHERE o.id = $1"
)

HELD_ORDER = 'SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1'

RELEASE_HELD = "UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, updated_at = now() WHERE status = 'held' AND (id = $1 OR ($2::text IS NOT NULL AND order_id = $2)) RETURNING id"

DUE_HOLDS = "SELECT id FROM event_registrations WHERE (status = 'held' AND hold_expires_at < $1::timestamptz) OR (status = 'offered' AND offer_expires_at < $1::timestamptz) OR (status = 'invited' AND offer_expires_at < $1::timestamptz) LIMIT 500"

EXPIRE_ONE = (
    "UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now()\n"
    "         WHERE id = $1 AND ((status = 'held' AND hold_expires_at < $2::timestamptz) OR (status = 'offered' AND offer_expires_at < $2::timestamptz) OR (status = 'invited' AND offer_expires_at < $2::timestamptz)) RETURNING id"
)

EXPIRE_SIBLINGS = (
    "UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, updated_at = now() WHERE order_id = $1 AND status = 'held' RETURNING id"
)

FIRST_WAITER = (
    'SELECT r.player_name AS "playerName", u.display_name AS payer, r.pay_method AS "payMethod" FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id\n'
    "     WHERE r.option_id = $1 AND r.status = 'waitlisted' ORDER BY r.waitlisted_at, r.created_at, r.id LIMIT 1"
)

TAKEN_EX_OPTION = f"SELECT count(*)::int AS n FROM event_registrations WHERE option_id = $1 AND status IN {REG_SEAT_SQL} AND id <> $2"
