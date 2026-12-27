SESSION_CANCELLED_AT = 'SELECT max(b.cancelled_at) AS "at" FROM bookings b WHERE b.session_id = $1'

SUMMARY_BOOKINGS = (
    'SELECT b.id, b.player_name AS "playerName", u.display_name AS "parentName",'
    ' COALESCE((SELECT sum(p.refunded_cents) FROM payments p WHERE p.booking_id = b.id), 0)::int AS "cardBackCents",'
    ' COALESCE((SELECT sum(p.fee_refunded_cents) FROM payments p WHERE p.booking_id = b.id), 0)::int AS "cardFeeBackCents",'
    ' COALESCE((SELECT sum(d.amount_cents) FROM refunds_due d WHERE d.booking_id = b.id AND d.sent_at IS NULL), 0)::int AS "dueCents",'
    ' (SELECT (array_agg(d.method ORDER BY d.created_at))[1] FROM refunds_due d WHERE d.booking_id = b.id AND d.sent_at IS NULL) AS "dueMethod",'
    ' (SELECT count(*)::int FROM refunds_due d WHERE d.booking_id = b.id AND d.sent_at IS NULL) AS "dueCount",'
    ' (SELECT d.id FROM refunds_due d WHERE d.booking_id = b.id AND d.sent_at IS NULL ORDER BY d.created_at LIMIT 1) AS "dueId",'
    ' COALESCE((SELECT sum(d.amount_cents) FROM refunds_due d WHERE d.booking_id = b.id AND d.sent_at IS NULL AND d.from_claim), 0)::int AS "dueClaimCents",'
    ' b.sent_cents AS "sentCents", b.sent_method AS "sentMethod", b.payment_status AS "paymentStatus", b.cancel_reported_cents AS "reportedCents",'
    ' b.cancel_reported_method AS "reportedMethod"'
    " FROM bookings b LEFT JOIN users u ON u.id = b.booked_by_user_id"
    " WHERE b.session_id = $1 AND b.status NOT IN ('held','invited','requested','waitlisted','offered','expired','declined')"
    " ORDER BY b.player_name, b.id"
)
