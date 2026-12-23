PAIR_ROW = (
    'SELECT r.id, r.event_id AS "eventId", r.option_id AS "optionId", r.player_id AS "playerId", r.player_name AS "playerName", r.booked_by_user_id AS "bookedBy",\n'
    '       r.status, r.partner_registration_id AS "partnerId", o.format, o.label AS "optionLabel", e.title AS "eventTitle", r.seed\n'
    "     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN events e ON e.id = r.event_id WHERE r.id = $1 FOR UPDATE OF r"
)

DRAW_EXISTS = "SELECT 1 FROM event_draws WHERE option_id = $1"

ENTRY_FOR_CODE = 'SELECT id, partner_registration_id AS "partnerId", status FROM event_registrations WHERE partner_invite_code = $1 AND option_id = $2'

PAIR_SET = "UPDATE event_registrations SET partner_registration_id = $2, looking_for_partner = false, updated_at = now() WHERE id = $1"

PAIR_WAITING_GET = 'SELECT waiting_partner_registration_id AS "partnerId", status, option_id AS "optionId" FROM event_registrations WHERE id = $1'

PAIR_WAITING_CLEAR = "UPDATE event_registrations SET waiting_partner_registration_id = NULL WHERE id = $1"

UNPAIR_SET = "UPDATE event_registrations SET partner_registration_id = NULL, looking_for_partner = true, updated_at = now() WHERE id = ANY($1)"
