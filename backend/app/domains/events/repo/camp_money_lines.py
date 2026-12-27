PAYER_NAME = 'SELECT display_name AS "name" FROM users WHERE id = $1'

FROZEN_STARTS = "SELECT billed_day_ids AS ids, billed_day_starts AS starts FROM event_registrations WHERE id = ANY($1)"
