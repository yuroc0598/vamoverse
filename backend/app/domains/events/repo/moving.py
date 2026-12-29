from app.domains.events.repo.events import REG_OPEN_SQL

MOVE_PLAYER = 'SELECT id, user_id AS "userId", guardian_user_id AS "guardianUserId", display_name AS "displayName", birth_date AS "birthDate", birth_year AS "birthYear", gender,\n       utr_singles AS "utrSingles", utr_doubles AS "utrDoubles", ntrp, wtn, utr_profile_id AS "utrProfileId", tier FROM players WHERE id = $1'

MOVE_WAITING_NAMES = "SELECT player_name AS name FROM event_registrations WHERE option_id = $1 AND status = 'waitlisted' ORDER BY waitlisted_at, created_at, id"

MOVE_TWIN = f"SELECT 1 FROM event_registrations WHERE option_id = $1 AND player_id = $2 AND id <> $3 AND status IN {REG_OPEN_SQL}"

MOVE_INSERT = """INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents, payment_status,
       photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip, looking_for_partner, partner_invite_code,
       refund_full_days_before, refund_late_pct, day_ids, per_day_cents, owed_since)
     SELECT $2, event_id, $3, provider_id, player_id, player_name, booked_by_user_id, 'confirmed', $7::text, $4, $5,
       photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip, false,
       CASE WHEN (SELECT format FROM event_options WHERE id = $3) = 'doubles' THEN $6 END,
       refund_full_days_before, refund_late_pct, COALESCE(day_ids, (SELECT day_ids FROM event_options WHERE id = event_registrations.option_id)), per_day_cents, COALESCE(owed_since, created_at)
     FROM event_registrations WHERE id = $1"""

MOVE_CHANGE_INSERT = "INSERT INTO event_registration_changes (id, registration_id, by_user_id, kind, before, after) VALUES ($1, $2, $3, 'move', $4, $5)"

MOVE_WAITING_BEFORE = "SELECT id FROM event_registrations WHERE option_id = $1 AND status = 'waitlisted'"

MOVE_GOT = "SELECT player_name AS name FROM event_registrations WHERE id = ANY($1) AND status IN ('confirmed','offered') ORDER BY updated_at"

PRIOR_SWITCH = (
    "SELECT after FROM event_registration_changes WHERE registration_id = $1 AND kind = 'move' AND after ? 'registrationId' ORDER BY at DESC, id DESC LIMIT 1"
)

MOVED_TO = "SELECT n.id AS \"registrationId\", o.label AS \"optionLabel\" FROM event_registration_changes c\n     JOIN event_registrations n ON n.id = c.after->>'registrationId' JOIN event_options o ON o.id = n.option_id\n     WHERE c.registration_id = $1 AND c.kind = 'move' ORDER BY c.at DESC, c.id DESC LIMIT 1"
