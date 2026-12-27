from app.domains.events.repo.events import REG_OPEN_SQL

JOIN_LINK = "SELECT 1 AS y FROM event_phone_invites WHERE option_id = $1 AND invite_id = $2"

COACH_NAME = "SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1"

INVITE_INSERT = (
    "INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents,\n"
    "       payment_status, hold_expires_at, waitlisted_at, photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip,\n"
    "       looking_for_partner, partner_invite_code, waiting_partner_registration_id, order_id, fee_share_cents, order_position, offer_expires_at)\n"
    "     VALUES ($1,$2,$3,$4,$5,$6,$7,'invited',NULL,$8,'none',NULL,NULL,false,NULL,NULL,NULL,NULL,NULL,false,NULL,NULL,NULL,NULL,NULL,$9)"
)

PHONE_USER = "SELECT id FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL"

SELF_PLAYER = "SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL"

JUNIOR_PLAYERS = "SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL"

CLIENT_INVITE_GET = "SELECT id FROM client_invites WHERE provider_id = $1 AND phone = $2 AND status = 'pending'"

CLIENT_INVITE_INSERT = "INSERT INTO client_invites (id, provider_id, name, phone) VALUES ($1, $2, $3, $4)"

PHONE_LINK_GET = "SELECT 1 AS y FROM event_phone_invites WHERE option_id = $1 AND invite_id = $2"

PHONE_LINK_INSERT = "INSERT INTO event_phone_invites (event_id, option_id, invite_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"

PHONE_LINK_DELIVERED = "UPDATE event_phone_invites SET delivered_at = now() WHERE option_id = $1 AND invite_id = $2"

VERIFIED_PHONE = "SELECT phone FROM users WHERE id = $1 AND phone_verified_at IS NOT NULL"

WAITING_INVITES = (
    'SELECT w.event_id AS "eventId", w.option_id AS "optionId", w.invite_id AS "inviteId" FROM event_phone_invites w\n'
    "     JOIN client_invites i ON i.id = w.invite_id\n"
    "     WHERE w.invite_id = ANY($1::text[]) AND w.delivered_at IS NULL AND i.provider_id = $2 AND i.phone = $3"
)

WAITLIST_INSERT = (
    "INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents,\n"
    "             payment_status, hold_expires_at, waitlisted_at, photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip,\n"
    "             looking_for_partner, partner_invite_code, waiting_partner_registration_id, order_id, fee_share_cents, order_position, offer_expires_at)\n"
    "           VALUES ($1,$2,$3,$4,$5,(SELECT display_name FROM players WHERE id = $5),$6,'waitlisted',NULL,$7,'none',NULL,now(),false,NULL,NULL,NULL,NULL,NULL,false,NULL,NULL,NULL,NULL,NULL,NULL)"
)

DUPE_STATUS = f"SELECT status FROM event_registrations WHERE option_id = $1 AND player_id = $2 AND status IN {REG_OPEN_SQL}"

LOCK_OPTION = "SELECT id FROM event_options WHERE id = $1 FOR UPDATE"

LAST_REMINDER = 'SELECT max(sent_at) AS "sentAt" FROM payment_reminders WHERE registration_id = $1 AND NOT skipped'

REMINDER_INSERT = "INSERT INTO payment_reminders (id, registration_id, kind, sent_by_user_id) VALUES ($1, $2, 'manual', $3)"

CANCEL_LINK_EVENT = 'SELECT event_id AS "eventId" FROM event_phone_invites WHERE invite_id = $1 AND delivered_at IS NULL'

CANCEL_DELETE_LINKS = "DELETE FROM event_phone_invites WHERE invite_id = $1"

CANCEL_LEFTOVER = "SELECT 1 AS y FROM event_phone_invites WHERE invite_id = $1 UNION ALL SELECT 1 AS y FROM offering_phone_invites WHERE invite_id = $1 AND delivered_at IS NULL UNION ALL SELECT 1 AS y FROM session_phone_invites WHERE invite_id = $1 AND delivered_at IS NULL LIMIT 1"

CANCEL_WITHDRAW = "UPDATE event_registrations SET status = 'withdrawn', cancelled_at = now(), cancelled_by_user_id = $2, offer_expires_at = NULL, updated_at = now() WHERE id = $1"

CANCEL_CHANGE_INSERT = "INSERT INTO event_registration_changes (id, registration_id, by_user_id, kind, before, after) VALUES ($1, $2, $3, 'withdraw', $4, $5)"
