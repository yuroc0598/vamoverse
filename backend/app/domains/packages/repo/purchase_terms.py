def sold_name(pack: str = "k") -> str:
    return f"COALESCE(pp.name, {pack}.name)"


ASKED_PRICE = "COALESCE(pp.price_cents, k.price_cents)"

PAID_PRICE = "COALESCE(pp.price_cents, 0)"

PAID_AT = "COALESCE(pp.confirmed_at, pp.created_at)"

SOLD_DAYS = "CASE WHEN pp.terms_kept THEN pp.valid_days ELSE k.valid_days END"
