from __future__ import annotations

from typing import TYPE_CHECKING

from app.domains.app_info.flags import report_v3_enabled
from app.domains.packages.service.packages import get_package, get_purchase
from app.domains.payments.service.core import get_payment
from app.domains.payments.service.quote_core import MoneyQuoteInputs
from app.domains.students.service.blocks import either_blocked, provider_user_id

if TYPE_CHECKING:
    from app.core.db import Db


async def build_checkout_quote_inputs(t: Db, lead_payment_id: str) -> MoneyQuoteInputs | None:
    lead = await get_payment(t, lead_payment_id)
    if lead is None:
        return None
    purchase_id = lead.get("packagePurchaseId")
    if not purchase_id:
        return None
    purchase = await get_purchase(t, purchase_id)
    if purchase is None or purchase["status"] != "pending":
        return None
    pkg = await get_package(t, purchase["packageId"])
    if pkg is None or not pkg["active"] or pkg["deletedAt"] is not None:
        return None
    if report_v3_enabled() and await either_blocked(t, lead["payerUserId"], await provider_user_id(t, pkg["providerId"])):
        return None
    return {
        "totalCents": lead["amountCents"] + lead["processingFeeCents"],
        "refundCents": pkg["priceCents"],
        "terms": (
            f"{purchase['id']}:{purchase['status']}:{pkg['priceCents']}:{pkg['priceCents']}:{pkg['credits']}:"
            f"{','.join(pkg['kinds'])}:{pkg['durationMinutes']}:{pkg['validDays']}:{pkg['active']}:{pkg['deletedAt']}"
        ),
        "deadlineMs": None,
        "detail": {
            "kind": "purchase",
            "purchase": purchase["id"],
            "price": pkg["priceCents"],
            "name": pkg["name"],
            "pkgPrice": pkg["priceCents"],
            "credits": pkg["credits"],
            "kinds": list(pkg["kinds"]),
            "duration": pkg["durationMinutes"],
            "validDays": pkg["validDays"],
            "active": pkg["active"],
        },
    }


async def current_quote_for(t: Db, lead_payment_id: str) -> MoneyQuoteInputs | None:
    return await build_checkout_quote_inputs(t, lead_payment_id)
