from app.domains.accounts.repo import players as players_repo

REFUND_ROWS = (
    'SELECT r.id, r.player_name AS "playerName", u.display_name AS "parentName",'
    f' CASE WHEN r.photo_consent THEN {players_repo.coach_photo_part_sql("e.creator_provider_id", "p")} END AS "photoUrl",'
    ' COALESCE((SELECT sum(p.refunded_cents) FROM payments p WHERE p.registration_id = r.id), 0)::int AS "cardBackCents",'
    ' COALESCE((SELECT sum(p.fee_refunded_cents) FROM payments p WHERE p.registration_id = r.id), 0)::int AS "cardFeeBackCents",'
    ' COALESCE((SELECT sum(d.amount_cents) FROM refunds_due d WHERE d.registration_id = r.id AND d.sent_at IS NULL), 0)::int AS "dueCents",'
    ' (SELECT (array_agg(d.method ORDER BY d.created_at))[1] FROM refunds_due d WHERE d.registration_id = r.id AND d.sent_at IS NULL) AS "dueMethod",'
    ' (SELECT count(*)::int FROM refunds_due d WHERE d.registration_id = r.id AND d.sent_at IS NULL) AS "dueCount",'
    ' (SELECT d.id FROM refunds_due d WHERE d.registration_id = r.id AND d.sent_at IS NULL ORDER BY d.created_at LIMIT 1) AS "dueId",'
    ' COALESCE((SELECT sum(d.amount_cents) FROM refunds_due d WHERE d.registration_id = r.id AND d.sent_at IS NOT NULL), 0)::int AS "sentCents",'
    ' (SELECT (array_agg(d.method ORDER BY d.created_at))[1] FROM refunds_due d WHERE d.registration_id = r.id AND d.sent_at IS NOT NULL) AS "sentMethod",'
    ' (SELECT max(d.sent_at) FROM refunds_due d WHERE d.registration_id = r.id AND d.sent_at IS NOT NULL) AS "sentAt",'
    " CASE WHEN r.status = 'confirmed' AND r.payment_status IN ('due','failed') THEN COALESCE(r.balance_due_cents, 0) ELSE 0 END AS \"owesCents\""
    " FROM event_registrations r JOIN events e ON e.id = r.event_id"
    " LEFT JOIN users u ON u.id = r.booked_by_user_id LEFT JOIN players p ON p.id = r.player_id"
    " WHERE r.event_id = $1 AND r.status IN ('held','confirmed','offered','cancelled','withdrawn')"
    " ORDER BY r.player_name, r.id"
)

CANCELLED_DAYS = (
    'SELECT id, date::text AS date, starts_at AS "startsAt", cancel_reason AS "cancelReason"'
    " FROM event_days WHERE event_id = $1 AND status = 'cancelled' ORDER BY starts_at DESC, id DESC"
)

OPTION_DAY_PRICES = (
    "SELECT o.price_cents AS price, COALESCE(cardinality(o.day_ids), (SELECT count(*)::int FROM event_days d WHERE d.event_id = $1)) AS days"
    " FROM event_options o WHERE o.event_id = $1"
)
