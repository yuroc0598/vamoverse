from app.domains.events.repo.coverage import reg_days_sql
from app.domains.events.repo.events import REG_OPEN_SQL
from app.domains.events.repo.registration_records import ROW_COLUMNS

CANCEL_PAYER = "SELECT u.display_name AS payer, (p.user_id IS NOT DISTINCT FROM r.booked_by_user_id) AS you FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id LEFT JOIN players p ON p.id = r.player_id WHERE r.id = $1"


def cancel_reg_update(clear_claim: str) -> str:
    return f"UPDATE event_registrations SET status = 'cancelled', payment_status = $2, cancelled_at = now(), cancelled_by_user_id = booked_by_user_id,\n    hold_expires_at = NULL, offer_expires_at = NULL, {clear_claim}, updated_at = now() WHERE id = $1"


WITHDRAW_UPDATE = "UPDATE event_registrations SET status = 'withdrawn', cancelled_at = now(), cancelled_by_user_id = $2, updated_at = now() WHERE id = $1"

FEE_CLOSE_UPDATE = (
    "UPDATE event_registrations SET status = 'late_cancelled', price_cents = $2, balance_due_cents = NULL, hold_expires_at = NULL, offer_expires_at = NULL,"
    " cancelled_at = now(), cancelled_by_user_id = booked_by_user_id, updated_at = now() WHERE id = $1"
)

WITHDRAW_CHANGE = "INSERT INTO event_registration_changes (id, registration_id, by_user_id, kind, before, after) VALUES ($1, $2, $3, 'withdraw', $4, $5)"

DAY_LOCK = 'SELECT starts_at AS "startsAt", status, date::text AS date FROM event_days WHERE id = $1 AND event_id = $2 FOR UPDATE'

DAY_CANCEL_UPDATE = "UPDATE event_days SET status = 'cancelled', cancel_reason = $2 WHERE id = $1"

DAY_COUNT_ON_DATE_SQL = (
    "SELECT count(*)::int AS n FROM event_days WHERE event_id = $1"
    " AND (starts_at AT TIME ZONE $2)::date = ($3::timestamptz AT TIME ZONE $2)::date AND status IN ('scheduled', 'cancelled')"
)

DAY_REGS = (
    f"SELECT {ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id\n"
    f"     WHERE r.event_id = $1 AND $2 = ANY({reg_days_sql('r', 'o')}) AND r.status IN ('held','confirmed','offered') FOR UPDATE OF r"
)

DAY_INVITED_REGS = (
    'SELECT r.id, r.player_name AS "playerName", r.booked_by_user_id AS "bookedByUserId", r.option_id AS "optionId", r.photo_consent AS "photoConsent" '
    "FROM event_registrations r WHERE r.event_id = $1 AND r.status = 'invited' FOR UPDATE OF r"
)

INVITE_REPRICE = "UPDATE event_registrations SET price_cents = $2, updated_at = now() WHERE id = $1 AND status = 'invited'"

INVITE_CLOSE = "UPDATE event_registrations SET status = 'expired', offer_expires_at = NULL, invite_end_reason = 'event_cancelled', updated_at = now() WHERE id = $1 AND status = 'invited'"

DECLINE_INVITE_UPDATE = "UPDATE event_registrations SET status = 'declined', offer_expires_at = NULL, updated_at = now() WHERE id = $1 AND status = 'invited'"

UNBOOKED_WITHOUT_DAYS = (
    'SELECT r.id, r.status, r.player_name AS "playerName", r.booked_by_user_id AS "bookedByUserId", r.photo_consent AS "photoConsent"'
    " FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.event_id = $1 AND r.status IN ('held','offered','waitlisted')"
    f" AND NOT EXISTS (SELECT 1 FROM event_days d WHERE d.id = ANY({reg_days_sql('r', 'o')}) AND d.status = 'scheduled') ORDER BY r.id FOR UPDATE OF r"
)

DAYS_STILL_ON = "SELECT id FROM event_days WHERE id = ANY($1) AND status = 'scheduled'"

CLOSE_UNBOOKED = "UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"

CLOSE_WITHOUT_DAYS = (
    "UPDATE event_registrations SET status = 'cancelled', cancelled_at = now(), cancelled_by_user_id = $2, hold_expires_at = NULL,"
    " offer_expires_at = NULL, updated_at = now() WHERE id = $1 AND status = 'confirmed'"
)

ACTIVE_DAYS = "SELECT id FROM event_days WHERE event_id = $1 AND (status = 'scheduled' OR id = $2)"

DAY_SENT_BACK_BUMP = (
    "UPDATE event_registrations SET sent_back_cents = GREATEST(sent_back_cents + $2, CASE WHEN status = 'confirmed' AND payment_status IN ('due','failed')"
    " THEN sent_cents - COALESCE(balance_due_cents, price_cents) END) WHERE id = $1 AND sent_at IS NOT NULL"
)

SIGNUP_DAY_GET = 'SELECT starts_at AS "startsAt", status FROM event_days WHERE id = $1 AND event_id = $2'

DAY_LIST = "SELECT id, starts_at AS \"startsAt\" FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at, id"

FAMILY_EVENT_REGS = (
    f"SELECT {ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id\n"
    "     WHERE r.event_id = $1 AND r.status IN ('held','confirmed','offered','late_cancelled')"
    " AND (r.booked_by_user_id = $2 OR r.player_id IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2))"
    " ORDER BY r.player_name, r.id"
)

FAMILY_SIGNED_UP = (
    f"SELECT {ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id\n"
    "     WHERE r.event_id = $1 AND r.status IN ('held','confirmed','offered')"
    " AND (r.booked_by_user_id = $2 OR r.player_id IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2))"
    " ORDER BY r.player_name, r.id"
)

FAMILY_EVENT_REGS_ALL = (
    f"SELECT {ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id\n"
    "     WHERE r.event_id = $1 AND r.status IN ('held','confirmed','offered','waitlisted')"
    " AND (r.booked_by_user_id = $2 OR r.player_id IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2))"
    " ORDER BY r.player_name, r.id"
)

OWN_PLAYER_ID = "SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL ORDER BY id LIMIT 1"

DAY_EVENT_ID = "SELECT event_id FROM event_days WHERE id = $1"

PLAYER_EVENT_REG_LOOKUP = (
    'SELECT id, status, player_name AS "playerName" FROM event_registrations WHERE event_id = $1 AND player_id = $2 ORDER BY created_at DESC, id DESC LIMIT 1'
)

SCHEDULED_DAYS = "SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled'"

SET_DAY_IDS = "UPDATE event_registrations SET day_ids = $2, updated_at = now() WHERE id = $1"

WHOLE_EVENT_UPDATE = "UPDATE events SET status = 'cancelled', cancel_reason = $2, updated_at = now() WHERE id = $1"

WHOLE_DAYS_UPDATE = "UPDATE event_days SET status = 'cancelled', cancel_reason = COALESCE(cancel_reason, $2) WHERE event_id = $1 AND status = 'scheduled' AND starts_at > $3::timestamptz"

WHOLE_REGS = (
    f"SELECT {ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.event_id = $1 AND (r.status IN {REG_OPEN_SQL}\n"
    "       OR (r.status = 'withdrawn' AND (r.paid_external_cents > 0 OR r.sent_at IS NOT NULL OR EXISTS (SELECT 1 FROM payments p WHERE p.registration_id = r.id\n"
    "         AND p.status IN ('succeeded','partially_refunded') AND p.amount_cents > p.refund_requested_cents)))) FOR UPDATE OF r"
)


def whole_reg_update() -> str:
    return "UPDATE event_registrations SET status = 'cancelled', payment_status = $2,\n      cancelled_at = now(), hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"


REMOVE_PAYER = "SELECT u.display_name AS name FROM users u WHERE u.id = $1"

DAY_START = 'SELECT starts_at AS "startsAt" FROM event_days WHERE id = $1'
