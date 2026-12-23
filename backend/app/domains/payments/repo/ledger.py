from app.domains.events.repo.coverage import reg_days_sql

GROUP_SQL = "CASE WHEN o.id IS NOT NULL THEN o.kind IN ('group', 'semi_private') WHEN ev.id IS NOT NULL THEN ev.kind IN ('camp', 'match') END"

PAYMENT_FROM = """
  JOIN users u ON u.id = p.payer_user_id JOIN providers pr ON pr.id = p.provider_id JOIN users pu ON pu.id = pr.user_id
  LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN sessions s ON s.id = b.session_id LEFT JOIN offerings o ON o.id = b.offering_id
  LEFT JOIN event_registrations er ON er.id = p.registration_id LEFT JOIN events ev ON ev.id = er.event_id LEFT JOIN event_options eo ON eo.id = er.option_id
  LEFT JOIN package_purchases pp ON pp.id = p.package_purchase_id LEFT JOIN packages pk ON pk.id = pp.package_id"""


def _payment_columns() -> str:
    return f"""
  COALESCE(p.order_id, p.checkout_lead_id, p.id) AS key, p.provider_id AS "providerId", p.payer_user_id AS "payerId", pu.display_name AS "providerName", u.display_name AS "payerName",
  COALESCE(b.player_name, er.player_name) AS player, COALESCE(o.title, ev.title || ' · ' || eo.label, pk.name) AS title, COALESCE(o.title, ev.title, pk.name) AS what, pu.id AS "providerUserId", p.order_id AS "orderId", p.booking_id AS "bookingId",
  p.registration_id AS "registrationId", p.package_purchase_id AS "purchaseId", s.starts_at AS "startsAt", COALESCE(o.timezone, ev.timezone) AS timezone,
  (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY({reg_days_sql("er", "eo")})) AS "firstDay", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY({reg_days_sql("er", "eo")})) AS "lastDay",
  {GROUP_SQL} AS "isGroup" """


def __getattr__(name: str) -> str:
    if name == "PAYMENT_COLUMNS":
        return _payment_columns()
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def direct_from(alias: str) -> str:
    return f"""
  LEFT JOIN bookings b ON b.id = {alias}.booking_id LEFT JOIN sessions s ON s.id = b.session_id LEFT JOIN offerings o ON o.id = b.offering_id
  LEFT JOIN event_registrations er ON er.id = {alias}.registration_id LEFT JOIN events ev ON ev.id = er.event_id LEFT JOIN event_options eo ON eo.id = er.option_id
  JOIN users u ON u.id = COALESCE(b.booked_by_user_id, er.booked_by_user_id) JOIN providers pr ON pr.id = {alias}.provider_id JOIN users pu ON pu.id = pr.user_id"""


def direct_columns(alias: str) -> str:
    return f"""
  COALESCE(b.order_id, er.order_id, {alias}.id) AS key, {alias}.provider_id AS "providerId", u.id AS "payerId", pu.display_name AS "providerName", u.display_name AS "payerName",
  COALESCE(b.player_name, er.player_name) AS player, COALESCE(o.title, ev.title || ' · ' || eo.label) AS title, COALESCE(o.title, ev.title) AS what, pu.id AS "providerUserId", COALESCE(b.order_id, er.order_id) AS "orderId", {alias}.booking_id AS "bookingId",
  {alias}.registration_id AS "registrationId", NULL::text AS "purchaseId", s.starts_at AS "startsAt", COALESCE(o.timezone, ev.timezone) AS timezone,
  (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY({reg_days_sql("er", "eo")})) AS "firstDay", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY({reg_days_sql("er", "eo")})) AS "lastDay",
  {GROUP_SQL} AS "isGroup" """


def card_payments_sql(cap: int) -> str:
    return f"""SELECT * FROM (SELECT p.id AS "rowId", p.paid_at AS at, p.amount_cents AS price, p.processing_fee_cents AS fee, 'card' AS method, {_payment_columns()}
     FROM payments p {PAYMENT_FROM}
     WHERE p.status IN ('succeeded','partially_refunded','refunded') AND p.paid_at IS NOT NULL AND p.purpose <> 'card_setup' AND p.paid_at < $3
       AND (p.payer_user_id = $1 OR p.provider_id = $2)) x ORDER BY at DESC, "rowId" LIMIT {cap + 1}"""


def card_refunds_sql(cap: int) -> str:
    return f"""SELECT * FROM (SELECT r.id AS "rowId", r.refunded_at AS at, r.amount_cents AS price, r.processing_fee_cents AS fee, 'card' AS method, {_payment_columns()}
     FROM payment_refunds r JOIN payments p ON p.id = r.payment_id {PAYMENT_FROM}
     WHERE r.refunded_at < $3 AND (p.payer_user_id = $1 OR p.provider_id = $2)) x ORDER BY at DESC, "rowId" LIMIT {cap + 1}"""


def outside_receipts_sql(cap: int) -> str:
    return f"""SELECT * FROM (SELECT x.id AS "rowId", x.received_at AS at, x.amount_cents AS price, 0 AS fee, COALESCE(x.method, 'cash') AS method, {direct_columns("x")}
     FROM outside_receipts x {direct_from("x")}
     WHERE x.reverses_id IS NULL AND x.amount_cents > 0 AND x.received_at < $3 AND NOT EXISTS (SELECT 1 FROM outside_receipts y WHERE y.reverses_id = x.id)
       AND (u.id = $1 OR x.provider_id = $2)) q ORDER BY at DESC, "rowId" LIMIT {cap + 1}"""


def direct_refund_events_sql(cap: int) -> str:
    return f"""WITH visible AS NOT MATERIALIZED (
       SELECT d.id AS "rowId", COALESCE(d.sent_at, d.created_at) AS at, d.created_at AS "createdAt", d.sent_at AS "sentAt",
         d.payer_ack_required AS "ackRequired", (d.payer_ack_required AND d.payer_acknowledged_at IS NULL) AS "needsAck",
         b.session_id AS "sessionId", er.event_id AS "eventId", d.amount_cents AS price, 0 AS fee, d.method AS method, {direct_columns("d")}
       FROM refunds_due d {direct_from("d")}
       WHERE u.id = $1 OR d.provider_id = $2
     ), completed AS (
       SELECT * FROM visible WHERE "sentAt" < $3 AND ("providerId" = $2 OR ("payerId" = $1 AND NOT "needsAck"))
       ORDER BY at DESC, "rowId" LIMIT {cap + 1}
     )
     SELECT *, false AS pending FROM completed
     UNION ALL
     SELECT *, true AS pending FROM visible WHERE $4::boolean AND
       (("sentAt" IS NULL AND "providerId" = $2) OR ("sentAt" IS NOT NULL AND "payerId" = $1 AND "needsAck"))
     ORDER BY pending, at DESC, "rowId"
"""


CAMP_REMINDER_SQL = """SELECT r.id, (SELECT max(p.sent_at) FROM payment_reminders p WHERE p.registration_id = r.id AND p.kind = 'manual' AND NOT p.skipped) AS at, e.timezone
     FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = ANY($1::text[]) AND e.kind = 'camp' AND r.order_id IS NULL"""


def photo_user_ok(viewer: str) -> str:
    return f"""(u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = {viewer} AND ub.blocked_user_id = u.id) OR (ub.blocker_user_id = u.id AND ub.blocked_user_id = {viewer}))
  AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id WHERE (bp.user_id = {viewer} AND pb.user_id = u.id) OR (bp.user_id = u.id AND pb.user_id = {viewer})))"""


def photo_providers_sql(viewer: str) -> str:
    return f"""SELECT u.id, u.avatar_url AS "photoUrl" FROM users u JOIN providers pr ON pr.user_id = u.id WHERE u.id = ANY($1::text[]) AND {photo_user_ok(viewer)}"""


def photo_payers_sql(viewer: str) -> str:
    return f"""SELECT u.id, u.avatar_url AS "photoUrl" FROM users u WHERE u.id = ANY($1::text[]) AND {photo_user_ok(viewer)}"""
