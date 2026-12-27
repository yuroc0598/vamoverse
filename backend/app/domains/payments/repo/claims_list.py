from app.domains.accounts.repo.players import coach_photo_part_sql
from app.domains.events.repo.coverage import reg_days_sql

CLAIM_LESSONS_SQL = f"""SELECT b.order_id AS "orderId", b.sent_at AS "sentAt", b.id, b.session_id AS "sessionId", b.player_id AS "playerId", b.player_name AS "playerName", CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END AS "payerName",
       u.display_name AS "payerLabel", (pl.guardian_user_id IS NULL AND pl.user_id = b.booked_by_user_id) AS "payerIsPlayer",
       CASE WHEN pl.guardian_user_id IS NULL AND pl.user_id = b.booked_by_user_id THEN {coach_photo_part_sql("$1", "pl")} END AS "photoUrl", o.title, s.starts_at AS "startsAt", o.timezone, COALESCE(b.sent_cents, b.price_cents) AS cents, b.sent_method AS method, o.pay_methods AS methods, COALESCE(b.balance_due_cents, b.price_cents) AS "owedCents"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN users u ON u.id = b.booked_by_user_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE b.provider_id = $1 AND b.sent_at IS NOT NULL AND b.not_received_at IS NULL AND b.payment_status IN ('due','failed','none')
       AND b.status IN ('confirmed','attended','late_cancelled','no_show','cancelled') ORDER BY s.starts_at, s.id"""


CLAIM_CAMPS_SQL = f"""SELECT r.order_id AS "orderId", r.sent_at AS "sentAt", r.id, r.event_id AS "eventId", r.player_id AS "playerId", r.player_name AS "playerName", CASE WHEN pl.guardian_user_id IS NOT NULL THEN u.display_name END AS "payerName",
       u.display_name AS "payerLabel", (pl.guardian_user_id IS NULL AND pl.user_id = r.booked_by_user_id) AS "payerIsPlayer",
       CASE WHEN pl.guardian_user_id IS NULL AND pl.user_id = r.booked_by_user_id THEN {coach_photo_part_sql("$1", "pl")} END AS "photoUrl", e.title, o.label, e.kind, (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")})) AS "startDate", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")})) AS "endDate",
       COALESCE(r.sent_cents, r.price_cents) AS cents, r.sent_method AS method, e.pay_methods AS methods,
       COALESCE(r.balance_due_cents, r.price_cents) AS "owedCents"
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
     JOIN users u ON u.id = r.booked_by_user_id LEFT JOIN players pl ON pl.id = r.player_id
     WHERE e.creator_provider_id = $1 AND r.sent_at IS NOT NULL AND r.not_received_at IS NULL AND r.payment_status IN ('due','failed','waived','none') AND r.status IN ('confirmed','cancelled','late_cancelled')
     ORDER BY o.label, o.id"""
