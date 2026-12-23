from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core.numbers import round_half_up, to_text
from app.core.text import fill
from app.shared.wording import MONEY_LINE_LABELS

if TYPE_CHECKING:
    from app.domains.payments.types import PlanId

PLANS: dict[str, dict[str, Any]] = {
    "free": {"label": "Free", "monthlyCents": 0, "feeBps": 200, "summary": "$0/month · 2% of each card payment"},
    "pro": {"label": "Pro", "monthlyCents": 3900, "feeBps": 0, "summary": "$39/month · no per-payment fee"},
}


def effective_plan(provider: Mapping[str, Any]) -> PlanId:
    return "pro" if provider.get("plan") == "pro" and provider.get("planStatus") in ("active", "past_due") else "free"


def platform_fee_cents(plan: PlanId, amount_cents: int) -> int:
    return round_half_up(amount_cents * PLANS[plan]["feeBps"] / 10_000)


def fee_label(plan: PlanId) -> str:
    if PLANS[plan]["feeBps"]:
        return fill(MONEY_LINE_LABELS["platformFeesPct"], pct=to_text(PLANS[plan]["feeBps"] / 100))
    return MONEY_LINE_LABELS["platformFeesPro"]
