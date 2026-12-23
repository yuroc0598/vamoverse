CLEAR_CLAIM = "sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = NULL"

PAID_WITH_CLAIMED_METHOD = "pay_method = CASE WHEN pay_method IS DISTINCT FROM 'card' AND sent_method IS NOT NULL THEN sent_method ELSE pay_method END"


def claim_columns(alias: str) -> str:
    return f'{alias}.sent_method AS "sentMethod", {alias}.sent_at AS "sentAt", {alias}.sent_cents AS "sentCents", {alias}.sent_back_cents AS "sentBackCents", {alias}.not_received_at AS "notReceivedAt"'


def shown_method_sql(alias: str) -> str:
    return f"CASE WHEN {alias}.sent_at IS NOT NULL AND {alias}.payment_status IN ('due','failed') THEN {alias}.sent_method ELSE {alias}.pay_method END"


def unclaimed_sql(alias: str, owed_sql: str, claim_counts: str = "true") -> str:
    return f"GREATEST(0, {owed_sql} - CASE WHEN ({claim_counts}) AND {alias}.sent_method IS NOT NULL AND {alias}.sent_at IS NOT NULL THEN GREATEST(0, COALESCE({alias}.sent_cents, 0) - {alias}.sent_back_cents) ELSE 0 END)"


def claim_for_sql(table: str) -> str:
    return f"SELECT {claim_columns('x')} FROM {table} x WHERE x.id = $1"


def clear_claim_sql(table: str) -> str:
    return f"UPDATE {table} SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = NULL WHERE id = $1"
