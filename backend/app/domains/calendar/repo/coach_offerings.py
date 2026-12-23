def offering_card_sql(today: str, fixture_time: str) -> str:
    return f"""o.id, o.title, o.kind, o.capacity, o.slots_per_day AS "slotsPerDay", o.audience, o.start_date::text AS "startDate", o.start_time::text AS "startTime", o.duration_minutes AS "durationMinutes",
       o.repeat_weekdays AS "repeatWeekdays", o.price_cents AS "priceCents", o.pay_methods AS methods, o.repeat_every_weeks AS "everyWeeks",
       CASE WHEN o.end_date IS NULL OR o.end_date < {today}::date THEN 0
         ELSE ceil((((o.end_date - GREATEST({today}::date, o.start_date)) / 7) + 1)::numeric / GREATEST(o.repeat_every_weeks, 1))::int END AS "weeksLeft",
       o.end_date::text AS "endDate",
       CASE WHEN o.visibility = 'invite' THEN (SELECT string_agg(DISTINCT b.player_name, ', ') FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.starts_at > COALESCE({fixture_time}::timestamptz, now()) AND b.status IN ('held','invited','confirmed','offered')) END AS students"""


ALL_OFFERINGS = f"""SELECT {offering_card_sql("$3", "$4")}, o.visibility, (o.status = 'archived' OR NOT EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.ends_at > COALESCE($4::timestamptz, now()))) AS past
     FROM offerings o WHERE o.provider_id = $1 AND o.kind = ANY($2)"""


OFFERINGS_TAB = f"""SELECT {offering_card_sql("$4", "$5")}
     FROM offerings o WHERE o.provider_id = $1 AND o.status = 'active' AND o.kind = ANY($2) AND (o.repeat_weekdays IS NOT NULL) = $3
       AND (o.repeat_weekdays IS NOT NULL OR o.start_date >= $4::date)
     ORDER BY o.start_date, o.start_time, o.id"""


CANCEL_WINDOW = "SELECT cancel_window_hours AS hours FROM providers WHERE id = $1"

HOSTED_EVENTS = """SELECT e.id, (SELECT min(d.date)::text FROM event_days d WHERE d.event_id = e.id) AS first, (SELECT max(d.date)::text FROM event_days d WHERE d.event_id = e.id) AS last,
       (e.status IN ('cancelled','completed') OR NOT EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' AND d.ends_at > COALESCE($2::timestamptz, now()))) AS past
     FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted'
     WHERE e.status IN ('draft','published','cancelled','completed')"""

OFFERING_INCOME = """
    SELECT DISTINCT b.offering_id AS id FROM bookings b WHERE b.offering_id = ANY($1::text[])
      AND b.price_cents > 0
      AND b.status NOT IN ('cancelled', 'expired', 'declined')
      AND b.payment_status NOT IN ('refunded', 'waived')
    UNION
    SELECT DISTINCT b.offering_id AS id FROM payments p JOIN bookings b ON b.id = p.booking_id
      WHERE b.offering_id = ANY($1::text[]) AND p.purpose <> 'card_setup'
      AND p.status IN ('succeeded', 'partially_refunded', 'disputed') AND p.amount_cents - p.refunded_cents > 0
    UNION
    SELECT DISTINCT b.offering_id AS id FROM outside_receipts r JOIN bookings b ON b.id = r.booking_id WHERE b.offering_id = ANY($1::text[])
    UNION
    SELECT DISTINCT b.offering_id AS id FROM claim_checks c JOIN bookings b ON b.id = c.booking_id
      WHERE b.offering_id = ANY($1::text[]) AND c.claim_cents > c.back_cents"""

EVENT_INCOME = """
    SELECT DISTINCT r.event_id AS id FROM event_registrations r WHERE r.event_id = ANY($1::text[])
      AND r.price_cents > 0
      AND r.status NOT IN ('cancelled', 'expired', 'declined', 'withdrawn')
      AND r.payment_status NOT IN ('refunded', 'waived')
    UNION
    SELECT DISTINCT r.event_id AS id FROM outside_receipts o JOIN event_registrations r ON r.id = o.registration_id WHERE r.event_id = ANY($1::text[])
    UNION
    SELECT DISTINCT r.event_id AS id FROM claim_checks c JOIN event_registrations r ON r.id = c.registration_id
      WHERE r.event_id = ANY($1::text[]) AND c.claim_cents > c.back_cents"""
