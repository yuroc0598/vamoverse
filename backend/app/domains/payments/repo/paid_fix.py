from app.domains.bookings.repo.owed import pay_deadline_sql

PAID_FIX_BOOKINGS_SQL = f"""SELECT b.id, o.pay_methods AS methods, b.pay_method AS current, b.player_name || '’s ' || o.title AS what, s.starts_at AS "startsAt", o.timezone, u.display_name AS payer,
         ({pay_deadline_sql("make_interval(hours => COALESCE(b.cancel_window_hours, pr.cancel_window_hours))")} <= $2::timestamptz) AS reminds
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN users u ON u.id = b.booked_by_user_id JOIN providers pr ON pr.id = b.provider_id
       WHERE b.id = ANY($1) AND b.payment_status = 'paid_external' AND NOT EXISTS (SELECT 1 FROM refunds_due d WHERE d.booking_id = b.id)"""


PAID_FIX_REGISTRATIONS_SQL = """SELECT r.id, e.pay_methods AS methods, r.pay_method AS current, r.player_name || '’s ' || e.title AS what, NULL AS "startsAt", e.timezone, u.display_name AS payer, false AS reminds
       FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN users u ON u.id = r.booked_by_user_id
       WHERE r.id = ANY($1) AND r.payment_status = 'paid_external' AND NOT EXISTS (SELECT 1 FROM refunds_due d WHERE d.registration_id = r.id)"""

MARK_PAID_WAYS_SQL = """SELECT 'b:' || b.id AS key, o.pay_methods AS methods, COALESCE(b.sent_method, b.pay_method) AS method,
       (b.payment_status IN ('failed','charging') OR (b.pay_method = 'card' AND s.starts_at <= $3::timestamptz)) AS trouble,
       CASE WHEN b.sent_at IS NOT NULL THEN b.sent_method END AS reported
     FROM bookings b JOIN offerings o ON o.id = b.offering_id JOIN sessions s ON s.id = b.session_id WHERE b.id = ANY($1)
     UNION ALL
     SELECT 'r:' || r.id, e.pay_methods, COALESCE(r.sent_method, r.pay_method), r.payment_status = 'failed',
       CASE WHEN r.sent_at IS NOT NULL THEN r.sent_method END
     FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = ANY($2)"""
