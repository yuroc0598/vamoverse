TITLES_USING = """SELECT title FROM offerings WHERE provider_id = $1 AND status = 'active' AND $2 = ANY(pay_methods)
     UNION ALL
     SELECT e.title FROM events e WHERE e.creator_provider_id = $1 AND e.status IN ('draft','published') AND $2 = ANY(e.pay_methods)
       AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.ends_at > $3::timestamptz)
     ORDER BY 1"""

OWED_COUNT = """SELECT (SELECT count(*) FROM bookings b WHERE b.provider_id = $1 AND b.pay_method = $2 AND b.payment_status IN ('due','failed') AND b.status IN ('confirmed','attended','late_cancelled','no_show'))::int
       + (SELECT count(*) FROM event_registrations r WHERE r.provider_id = $1 AND r.pay_method = $2 AND r.payment_status IN ('due','failed') AND r.status = 'confirmed')::int AS owed"""

UPDATE_PAYHOW = """UPDATE providers SET venmo_handle = CASE WHEN $2::boolean THEN $3 ELSE venmo_handle END,
       zelle_contact = CASE WHEN $4::boolean THEN $5 ELSE zelle_contact END, takes_cash = COALESCE($6, takes_cash), pay_setup_at = COALESCE(pay_setup_at, CASE WHEN $7::boolean THEN now() END), updated_at = now() WHERE id = $1"""

SET_VENMO_QR = "UPDATE providers SET venmo_qr = $2, pay_setup_at = COALESCE(pay_setup_at, now()), updated_at = now() WHERE id = $1"

SET_ZELLE_QR = "UPDATE providers SET zelle_qr = $2, pay_setup_at = COALESCE(pay_setup_at, now()), updated_at = now() WHERE id = $1"

CLEAR_VENMO_QR = "UPDATE providers SET venmo_qr = NULL, updated_at = now() WHERE id = $1"

CLEAR_ZELLE_QR = "UPDATE providers SET zelle_qr = NULL, updated_at = now() WHERE id = $1"
