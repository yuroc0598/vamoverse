from app.domains.events.repo.coverage import OWED_SINCE_SQL, reg_days_sql
from app.domains.events.repo.views import REGISTRATION_COLUMNS, REGISTRATION_FROM
from app.domains.payments.repo.direct import in_hand_sql

FEE_LEFT_SQL = (
    "(SELECT COALESCE(sum(p.processing_fee_cents - p.fee_refund_requested_cents), 0) FROM payments p\n"
    "     WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded'))::int"
)

_CLAIM_COLUMNS = (
    'r.sent_method AS "sentMethod", r.sent_at AS "sentAt", r.sent_cents AS "sentCents", '
    'r.sent_back_cents AS "sentBackCents", r.not_received_at AS "notReceivedAt"'
)

KEPT_FEE_SQL = '(SELECT COALESCE(sum(k.kept_cents), 0) FROM event_day_kept_fees k WHERE k.registration_id = r.id)::int AS "keptFeeCents"'

ROW_COLUMNS = (
    'r.id, r.event_id AS "eventId", r.option_id AS "optionId", r.provider_id AS "providerId", r.player_id AS "playerId",\n'
    '  r.player_name AS "playerName", r.booked_by_user_id AS "bookedByUserId", r.status, r.pay_method AS "payMethod", '
    'r.price_cents AS "priceCents",\n'
    '  r.payment_status AS "paymentStatus", r.balance_due_cents AS "balanceDueCents", r.photo_consent AS "photoConsent", '
    f'{reg_days_sql("r", "o")} AS "dayIds", r.paid_external_cents AS "paidExternalCents", {in_hand_sql("r")}, {_CLAIM_COLUMNS},\n'
    "  (SELECT COALESCE(sum(p.amount_cents - p.refund_requested_cents), 0) FROM payments p\n"
    "     WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded','refunded'))::int AS \"paidCents\",\n"
    f'  {FEE_LEFT_SQL} AS "feeLeftCents", {KEPT_FEE_SQL},\n'
    '  r.refund_full_days_before AS "refundFullDaysBefore", r.refund_late_pct AS "refundLatePct", r.refund_first_day_id AS "refundFirstDayId",\n'
    '  r.per_day_cents AS "perDayCents", r.hold_expires_at AS "holdExpiresAt", r.offer_expires_at AS "offerExpiresAt",\n'
    f'  r.waitlisted_at AS "waitlistedAt", r.admitted_at AS "admittedAt", {OWED_SINCE_SQL} AS "owedSince",\n'
    '  r.waiver_id AS "waiverId", r.order_id AS "orderId"'
)


def registration_by_id(for_update: bool = False) -> str:
    return (
        f"SELECT {ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.id = $1{' FOR UPDATE OF r' if for_update else ''}"
    )


REGISTRATION_VIEW = f"SELECT {REGISTRATION_COLUMNS} {REGISTRATION_FROM} WHERE r.id = $1"


def hosts_for_event(co_hosts_only: bool = False) -> str:
    return f"SELECT user_id AS \"userId\" FROM event_hosts WHERE event_id = $1 AND status = 'accepted' AND user_id IS NOT NULL{" AND role = 'cohost'" if co_hosts_only else ''}"


OPTION_LABEL = "SELECT label FROM event_options WHERE id = $1"

PAYER_NAME = "SELECT display_name AS name FROM users WHERE id = $1"
