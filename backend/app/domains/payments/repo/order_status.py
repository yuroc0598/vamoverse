from app.domains.bookings.repo.owed import (
    COACH_OWED_SQL,
    EARLY_COACH_SQL,
    OWED_AMOUNT_SQL,
    OWED_SQL,
    PLAYER_OWES_SQL,
    SCHEDULED_CARD_SQL,
)
from app.domains.events.repo.coverage import reg_days_sql
from app.domains.events.repo.events import REG_OWED_SQL
from app.domains.packages.repo.purchase_terms import ASKED_PRICE, sold_name
from app.domains.payments.repo.claim_checks import BOOKING_TERMS, SIGNUP_MONEY, SIGNUP_TERMS
from app.domains.payments.repo.holds import held_cents_sql
from app.domains.payments.repo.order_payment_snapshot import (
    REGISTRATION_OUTSIDE_CENTS_SQL,
)


def payer_part_sql(row: str, player: str, viewer: str) -> str:
    return f"({row}.booked_by_user_id = {viewer} OR COALESCE({player}.guardian_user_id = {viewer}, false))"


def pending_bookings_sql(early: bool) -> str:
    as_early = f"b.provider_id = $2 AND {EARLY_COACH_SQL} AND {OWED_AMOUNT_SQL} > 0" if early else "false"
    card_open = "(b.pay_method = 'card' AND b.payment_status = 'due' AND b.status IN ('confirmed','attended','late_cancelled','no_show'))"
    return f"""SELECT b.id, b.order_id AS "orderId",
       ({payer_part_sql("b", "pl", "$1")} AND (({OWED_SQL} AND {PLAYER_OWES_SQL}) OR (b.status = 'held' AND b.hold_expires_at > now()) OR {card_open} OR (b.sent_at IS NOT NULL AND b.not_received_at IS NULL AND b.status = 'cancelled' AND b.payment_status IN ('due','failed','none')))) AS "asPayer",
       (b.provider_id = $2 AND ({COACH_OWED_SQL} OR {SCHEDULED_CARD_SQL} OR (b.sent_at IS NOT NULL AND b.not_received_at IS NULL AND b.status = 'cancelled' AND b.payment_status IN ('due','failed','none')))) AS "asProvider",
       ({as_early}) AS "asEarly",
       b.status, b.payment_status AS "paymentStatus", b.pay_method AS "payMethod", b.card_timing AS "cardTiming",
       (SELECT min(p.charge_at) FROM payments p WHERE p.booking_id = b.id AND p.mode = 'off_session' AND p.status = 'pending') AS "plannedAt",
       (EXISTS (SELECT 1 FROM payment_methods pm WHERE pm.user_id = b.booked_by_user_id AND pm.is_default)) AS "cardSaved",
       {OWED_AMOUNT_SQL} AS base, b.price_cents AS price, b.fee_share_cents AS "feeShare", b.sent_at AS "sentAt", b.sent_cents AS "sentCents", b.sent_method AS "sentMethod",
       {held_cents_sql("b", "booking_id")} AS "heldCents", {BOOKING_TERMS},
       pu.display_name AS "providerName", ub.display_name AS "payerName", pu.id AS "providerUserId", ub.id AS "payerUserId", (pl.guardian_user_id IS NOT NULL) AS "isKid", b.player_id AS "playerId", b.player_name AS player, o.title,
       s.starts_at AS "startsAt", o.timezone, NULL::text AS "firstDay", NULL::text AS "lastDay", NULL::timestamptz[] AS "campDays", NULL::timestamptz[] AS "billedDays", NULL::timestamptz[] AS "rowDays", NULL::timestamptz[] AS "campStarts",
       (SELECT count(*)::int FROM sessions sib WHERE sib.offering_id = s.offering_id AND (sib.starts_at AT TIME ZONE o.timezone)::date = (s.starts_at AT TIME ZONE o.timezone)::date AND sib.status IN ('scheduled', 'cancelled', 'completed')) AS "sameDaySessions",
       s.id AS "sessionId", NULL::text AS "eventId", s.ends_at AS "endsAt", COALESCE(b.cancel_window_hours, pr.cancel_window_hours) AS "cancelWindowHours", pr.timezone AS "providerZone", NULL::text AS "eventTitle", COALESCE((SELECT od.payer_user_id = $1 FROM orders od WHERE od.id = b.order_id), false) AS "orderPayer",
       (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND 'card' = ANY(o.pay_methods)) AS "cardOk",
       ARRAY_REMOVE(ARRAY[CASE WHEN 'venmo' = ANY(o.pay_methods) AND pr.venmo_handle IS NOT NULL THEN 'venmo' END, CASE WHEN 'zelle' = ANY(o.pay_methods) AND (pr.zelle_contact IS NOT NULL OR pr.zelle_qr IS NOT NULL) THEN 'zelle' END], NULL) AS "sentWays",
       o.pay_methods AS accepted, ({PLAYER_OWES_SQL}) AS "playerOwes", (b.booked_by_user_id = $1) AS "bookedByViewer",
       (SELECT max(x.sent_at) FROM payment_reminders x WHERE x.booking_id = b.id AND NOT x.skipped) AS "lastRemindedAt",
       (SELECT max(x.sent_at) FROM payment_reminders x WHERE x.booking_id = b.id AND x.kind = 'manual' AND NOT x.skipped) AS "lastManualAt",
       (o.kind IN ('group', 'semi_private')) AS "isGroup"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
       JOIN providers pr ON pr.id = b.provider_id JOIN users pu ON pu.id = pr.user_id JOIN users ub ON ub.id = b.booked_by_user_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE ({payer_part_sql("b", "pl", "$1")} OR b.provider_id = $2)
       AND (({OWED_SQL}) OR (b.status = 'held' AND b.hold_expires_at > now()) OR ({payer_part_sql("b", "pl", "$1")} AND {card_open}) OR (b.provider_id = $2 AND {SCHEDULED_CARD_SQL}) OR (b.sent_at IS NOT NULL AND b.not_received_at IS NULL AND b.status = 'cancelled' AND b.payment_status IN ('due','failed','none')))
       AND ($3::text[] IS NULL OR b.id = ANY($3) OR b.order_id IN (SELECT x.order_id FROM bookings x WHERE x.id = ANY($3) AND x.order_id IS NOT NULL))
     ORDER BY b.order_position, b.created_at, b.id"""


def pending_registrations_sql(early: bool) -> str:
    base = (
        f"CASE WHEN r.order_id IS NOT NULL AND r.provider_id = $2 THEN {REGISTRATION_OUTSIDE_CENTS_SQL} ELSE COALESCE(r.balance_due_cents, r.price_cents) END"
        if early
        else "COALESCE(r.balance_due_cents, r.price_cents)"
    )
    return f"""SELECT r.id, r.order_id AS "orderId",
       ({payer_part_sql("r", "pl", "$1")} AND ({REG_OWED_SQL} OR (r.status = 'held' AND r.hold_expires_at > $4::timestamptz) OR (r.sent_at IS NOT NULL AND r.not_received_at IS NULL AND r.status IN ('confirmed','cancelled','late_cancelled') AND r.payment_status IN ('due','failed','waived','none')))) AS "asPayer",
       (r.provider_id = $2 AND ({REG_OWED_SQL} OR (r.sent_at IS NOT NULL AND r.not_received_at IS NULL AND r.status IN ('confirmed','cancelled','late_cancelled') AND r.payment_status IN ('due','failed','waived','none')))) AS "asProvider",
       false AS "asEarly",
       r.status, r.payment_status AS "paymentStatus", r.pay_method AS "payMethod", NULL::text AS "cardTiming",
       NULL::timestamptz AS "plannedAt", false AS "cardSaved",
       {base} AS base,
       r.price_cents AS price, r.fee_share_cents AS "feeShare", r.sent_at AS "sentAt", r.sent_cents AS "sentCents", r.sent_method AS "sentMethod",
       {held_cents_sql("r", "registration_id")} AS "heldCents", {SIGNUP_TERMS},
       pu.display_name AS "providerName", ub.display_name AS "payerName", pu.id AS "providerUserId", ub.id AS "payerUserId", (pl.guardian_user_id IS NOT NULL) AS "isKid", r.player_id AS "playerId", r.player_name AS player, CASE WHEN e.kind = 'match' THEN e.title || ' · ' || o.label ELSE e.title END AS title,
       NULL::timestamptz AS "startsAt", e.timezone,
       (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(COALESCE(r.billed_day_ids, {reg_days_sql("r", "o")})) AND (r.billed_day_ids IS NOT NULL OR d.status = 'scheduled')) AS "firstDay", (SELECT max(d.date)::text FROM event_days d WHERE d.id = ANY(COALESCE(r.billed_day_ids, {reg_days_sql("r", "o")})) AND (r.billed_day_ids IS NOT NULL OR d.status = 'scheduled')) AS "lastDay",
       (SELECT COALESCE(array_agg(d.starts_at ORDER BY d.starts_at), '{{}}') FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled') AS "campDays",
       COALESCE(r.billed_day_starts, (SELECT COALESCE(array_agg(d.starts_at ORDER BY d.starts_at), '{{}}') FROM event_days d WHERE d.id = ANY(COALESCE(r.billed_day_ids, {reg_days_sql("r", "o")})))) AS "billedDays",
       COALESCE(r.billed_day_starts, (SELECT COALESCE(array_agg(d.starts_at ORDER BY d.starts_at), '{{}}') FROM event_days d WHERE d.id = ANY(COALESCE(r.billed_day_ids, {reg_days_sql("r", "o")})) AND (r.billed_day_ids IS NOT NULL OR d.status = 'scheduled'))) AS "rowDays",
       (SELECT COALESCE(array_agg(d.starts_at ORDER BY d.starts_at), '{{}}') FROM event_days d WHERE d.event_id = e.id AND d.status IN ('scheduled', 'cancelled')) AS "campStarts",
       NULL::text AS "sessionId", e.id AS "eventId", NULL::timestamptz AS "endsAt", NULL::int AS "cancelWindowHours", pr.timezone AS "providerZone", CASE WHEN e.kind = 'match' THEN e.title || ' · ' || o.label ELSE e.title END AS "eventTitle", COALESCE((SELECT od.payer_user_id = $1 FROM orders od WHERE od.id = r.order_id), false) AS "orderPayer",
       (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND 'card' = ANY(e.pay_methods)) AS "cardOk",
       ARRAY_REMOVE(ARRAY[CASE WHEN 'venmo' = ANY(e.pay_methods) AND ep.venmo_handle IS NOT NULL THEN 'venmo' END, CASE WHEN 'zelle' = ANY(e.pay_methods) AND (ep.zelle_contact IS NOT NULL OR ep.zelle_qr IS NOT NULL) THEN 'zelle' END], NULL) AS "sentWays",
       e.pay_methods AS accepted, true AS "playerOwes", (r.booked_by_user_id = $1) AS "bookedByViewer",
       (SELECT max(x.sent_at) FROM payment_reminders x WHERE x.registration_id = r.id AND NOT x.skipped) AS "lastRemindedAt",
       (SELECT max(x.sent_at) FROM payment_reminders x WHERE x.registration_id = r.id AND x.kind = 'manual' AND NOT x.skipped) AS "lastManualAt",
       (e.kind IN ('camp', 'match')) AS "isGroup"
     FROM event_registrations r {SIGNUP_MONEY} JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
       JOIN providers pr ON pr.id = r.provider_id JOIN providers ep ON ep.id = e.creator_provider_id JOIN users pu ON pu.id = pr.user_id JOIN users ub ON ub.id = r.booked_by_user_id LEFT JOIN players pl ON pl.id = r.player_id
     WHERE ({payer_part_sql("r", "pl", "$1")} OR r.provider_id = $2)
       AND ({REG_OWED_SQL} OR (r.status = 'held' AND r.hold_expires_at > $4::timestamptz) OR (r.sent_at IS NOT NULL AND r.not_received_at IS NULL AND r.status IN ('confirmed','cancelled','late_cancelled') AND r.payment_status IN ('due','failed','waived','none')))
       AND ($3::text[] IS NULL OR r.id = ANY($3) OR r.order_id IN (SELECT x.order_id FROM event_registrations x WHERE x.id = ANY($3) AND x.order_id IS NOT NULL))
     ORDER BY r.order_position, r.created_at, r.id"""


PENDING_PURCHASES_SQL = f"""SELECT pp.id, pp.provider_id AS "providerId", (pp.owner_user_id = $1) AS "asPayer", (pp.provider_id = $2) AS "asProvider",
       pp.pay_method AS "payMethod", {ASKED_PRICE} AS price, {sold_name()} AS pack,
       pu.display_name AS "providerName", ub.display_name AS "ownerName", pu.id AS "providerUserId", ub.id AS "payerUserId",
       pp.created_at AS "createdAt", pp.credits_total AS credits, pr.timezone AS "providerZone", pp.credits_used AS "creditsUsed", pp.expires_at AS "expiresAt"
     FROM package_purchases pp JOIN packages k ON k.id = pp.package_id
       JOIN providers pr ON pr.id = pp.provider_id JOIN users pu ON pu.id = pr.user_id JOIN users ub ON ub.id = pp.owner_user_id
     WHERE pp.status = 'pending' AND pp.pay_method IS NOT NULL AND pp.pay_method <> 'card'
       AND (pp.owner_user_id = $1 OR pp.provider_id = $2)
     ORDER BY pp.created_at, pp.id"""

ORDER_COUNTS_SQL = """SELECT order_id AS "orderId", count(*) FILTER (WHERE live)::int AS live, count(*)::int AS size FROM (
       SELECT order_id, (status IN ('confirmed','attended','late_cancelled','no_show','held') OR (status = 'cancelled' AND sent_at IS NOT NULL AND not_received_at IS NULL)) AS live FROM bookings WHERE order_id = ANY($1)
       UNION ALL SELECT order_id, (status IN ('confirmed','held','late_cancelled') OR (status = 'cancelled' AND sent_at IS NOT NULL AND not_received_at IS NULL)) FROM event_registrations WHERE order_id = ANY($1)) x GROUP BY order_id"""
