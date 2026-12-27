from app.domains.packages.repo.purchase_terms import PAID_AT, PAID_PRICE, sold_name

DESCRIPTION_SQL = f"""COALESCE(
  CASE WHEN p.purpose IN ('late_cancel_fee','no_show_fee') THEN o.title || ' · ' || CASE p.purpose WHEN 'late_cancel_fee' THEN 'late-cancel fee' ELSE 'no-show fee' END
       ELSE o.title END,
  {sold_name("pk")}, ev.title, initcap(replace(p.purpose, '_', ' ')))"""

PAYMENT_JOINS = """JOIN users u ON u.id = p.payer_user_id
  LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN offerings o ON o.id = b.offering_id LEFT JOIN sessions s ON s.id = b.session_id
  LEFT JOIN package_purchases pp ON pp.id = p.package_purchase_id LEFT JOIN packages pk ON pk.id = pp.package_id
  LEFT JOIN event_registrations er ON er.id = p.registration_id LEFT JOIN events ev ON ev.id = er.event_id
  LEFT JOIN players pl ON pl.id = COALESCE(b.player_id, er.player_id)"""


MONEY_ROWS_SQL = f"""SELECT p.paid_at AS at, 'payment' AS type, p.id AS "paymentId", p.purpose, {DESCRIPTION_SQL} AS description, s.starts_at AS "sessionAt",
       u.display_name AS "payerName", p.amount_cents AS "amountCents", p.processing_fee_cents AS "processingFeeCents", p.platform_fee_cents AS "platformFeeCents",
       p.amount_cents - p.platform_fee_cents AS "netCents", NULL AS method, COALESCE(b.player_name, er.player_name, u.display_name) AS "playerName", CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END AS "parentName"
     FROM payments p {PAYMENT_JOINS}
     WHERE p.provider_id = $1 AND p.purpose <> 'card_setup' AND p.paid_at >= $2 AND p.paid_at < $3
     UNION ALL
     SELECT r.refunded_at, 'refund', p.id, p.purpose, {DESCRIPTION_SQL}, s.starts_at, u.display_name,
       -r.amount_cents, -r.processing_fee_cents, -r.platform_fee_refunded_cents, -(r.amount_cents - r.platform_fee_refunded_cents), NULL, COALESCE(b.player_name, er.player_name, u.display_name), CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END
     FROM payment_refunds r JOIN payments p ON p.id = r.payment_id {PAYMENT_JOINS}
     WHERE p.provider_id = $1 AND r.refunded_at >= $2 AND r.refunded_at < $3
     UNION ALL
     SELECT p.disputed_at, 'dispute', p.id, p.purpose, {DESCRIPTION_SQL}, s.starts_at, u.display_name, p.amount_cents, 0, 0, 0, NULL, COALESCE(b.player_name, er.player_name, u.display_name), CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END
     FROM payments p {PAYMENT_JOINS}
     WHERE p.provider_id = $1 AND p.disputed_at >= $2 AND p.disputed_at < $3
     UNION ALL
     SELECT rc.received_at, 'paid_outside', rc.id,
       CASE WHEN rc.registration_id IS NOT NULL THEN 'event' WHEN b.status = 'late_cancelled' THEN 'late_cancel_fee' WHEN b.status = 'no_show' THEN 'no_show_fee' ELSE 'booking' END,
       COALESCE(o.title, ev.title), s.starts_at, u.display_name, rc.amount_cents, 0, 0, rc.amount_cents, rc.method, COALESCE(b.player_name, er.player_name, u.display_name), CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END
     FROM outside_receipts rc LEFT JOIN bookings b ON b.id = rc.booking_id LEFT JOIN offerings o ON o.id = b.offering_id LEFT JOIN sessions s ON s.id = b.session_id
       LEFT JOIN event_registrations er ON er.id = rc.registration_id LEFT JOIN events ev ON ev.id = er.event_id
       JOIN users u ON u.id = COALESCE(b.booked_by_user_id, er.booked_by_user_id) LEFT JOIN players pl ON pl.id = COALESCE(b.player_id, er.player_id)
     WHERE rc.provider_id = $1 AND rc.received_at >= $2 AND rc.received_at < $3 AND rc.reverses_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = rc.id)
     UNION ALL
     SELECT {PAID_AT}, 'paid_outside', pp.id, 'pack', {sold_name()}, NULL::timestamptz, u.display_name,
       {PAID_PRICE}, 0, 0, {PAID_PRICE}, pp.pay_method, u.display_name, NULL::text
     FROM package_purchases pp JOIN packages k ON k.id = pp.package_id JOIN users u ON u.id = pp.owner_user_id
     WHERE pp.provider_id = $1 AND pp.status = 'active' AND {PAID_AT} >= $2 AND {PAID_AT} < $3
       AND pp.pay_method IN ('cash', 'venmo', 'zelle')
     UNION ALL
     SELECT d.sent_at, 'sent_back', NULL, CASE WHEN d.booking_id IS NULL THEN 'event' ELSE 'booking' END,
       COALESCE(o.title, ev.title), s.starts_at, u.display_name, -d.amount_cents, 0, 0, -d.amount_cents, d.method, COALESCE(b.player_name, er.player_name, u.display_name), CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END
     FROM refunds_due d LEFT JOIN bookings b ON b.id = d.booking_id LEFT JOIN offerings o ON o.id = b.offering_id LEFT JOIN sessions s ON s.id = b.session_id
       LEFT JOIN event_registrations er ON er.id = d.registration_id LEFT JOIN events ev ON ev.id = er.event_id
       JOIN users u ON u.id = COALESCE(b.booked_by_user_id, er.booked_by_user_id) LEFT JOIN players pl ON pl.id = COALESCE(b.player_id, er.player_id)
     WHERE d.provider_id = $1 AND d.sent_at >= $2 AND d.sent_at < $3
     ORDER BY 1, 2"""


RECEIPT_TARGETS_SQL = 'SELECT id, booking_id AS "bookingId", registration_id AS "registrationId" FROM outside_receipts WHERE id = ANY($1)'

SESSIONS_COUNT_SQL = """SELECT count(*)::int AS n FROM sessions s
     WHERE s.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3 AND s.status <> 'cancelled'
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','attended','no_show'))"""

FIRST_MONEY_SQL = """SELECT LEAST(pr.created_at, (SELECT min(p.paid_at) FROM payments p WHERE p.provider_id = pr.id),
       (SELECT min(r.refunded_at) FROM payment_refunds r JOIN payments p ON p.id = r.payment_id WHERE p.provider_id = pr.id)) AS at
     FROM providers pr WHERE pr.id = $1"""

EVENT_DAYS_COUNT_SQL = """SELECT count(*)::int AS n FROM event_days d JOIN events e ON e.id = d.event_id
       WHERE e.creator_provider_id = $1 AND d.status = 'scheduled' AND e.status IN ('published','completed') AND d.starts_at >= $2 AND d.starts_at < $3"""
