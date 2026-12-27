INVITES = "SELECT id, created_at AS at FROM bookings WHERE id = ANY($1::text[])"

INVITE_SERIES = "SELECT min(created_at) AS at FROM bookings WHERE offering_id = $1 AND player_id = $2 AND status = 'invited'"

OFFERS_BOOKING = "SELECT id, COALESCE(offer_expires_at - interval '30 minutes', created_at) AS at FROM bookings WHERE id = ANY($1::text[])"

OFFERS_REGISTRATION = "SELECT id, created_at AS at FROM event_registrations WHERE id = ANY($1::text[])"

MOVES = "SELECT id, moved_at AS at FROM bookings WHERE id = ANY($1::text[])"

CHECKS = "SELECT id, created_at AS at FROM claim_checks WHERE id = ANY($1::text[])"

CLAIMS_BOOKING = "SELECT COALESCE(order_id, id) AS id, max(sent_at) AS at FROM bookings WHERE COALESCE(order_id, id) = ANY($1::text[]) GROUP BY 1"

CLAIMS_REGISTRATION = (
    "SELECT COALESCE(order_id, id) AS id, max(sent_at) AS at FROM event_registrations WHERE COALESCE(order_id, id) = ANY($1::text[]) GROUP BY 1"
)

REQUESTS = "SELECT id, created_at AS at FROM bookings WHERE id = ANY($1::text[])"

WAITING = "SELECT id, COALESCE(waitlisted_at, created_at) AS at FROM bookings WHERE id = ANY($1::text[])"

ATTENDANCE = "SELECT id, ends_at AS at FROM sessions WHERE id = ANY($1::text[])"

CHANGE_ANSWER_BY = "SELECT id, answer_by AS at FROM move_changes WHERE id = ANY($1::text[])"

DONE_ITEMS = """SELECT item_id AS id, kind, title, context, detail, at, outcome, completed_at AS "completedAt", path FROM todo_done
     WHERE user_id = $1 AND completed_at > now() - make_interval(days => $2) ORDER BY completed_at DESC, item_id LIMIT $3"""
