from datetime import datetime

from app.core import clock
from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.types import Actor
from app.domains.availability.repo import open as repo
from app.domains.availability.service.open import provider_terms
from app.domains.availability.service.slot_token import read_slot
from app.domains.availability.types import SlotQuote
from app.domains.bookings.service.invite_texts import suggested_method
from app.domains.bookings.service.quote_terms import pay_terms_sentences, slot_terms_version
from app.domains.bookings.service.sent import may_see_payee, prebooking_how_to_pay
from app.domains.packages.service.packages import credit_balance
from app.domains.payments.service.direct import pay_note
from app.domains.payments.service.payhow import get_paid, pay_options_for
from app.domains.students.service.blocks import provider_user_id
from app.shared.types import PayMethod


async def slot_quote(db: Db, actor: Actor | None, slot_token: str, at: datetime | None = None) -> SlotQuote:
    claims = read_slot(slot_token)
    if claims is None:
        raise fail.conflict("That time was just taken. Pick another time.", {"reason": "time_unavailable", "nextAvailableDate": None})
    paid = await get_paid(db, claims["p"])
    methods: list[PayMethod] = [m["method"] for m in paid["methods"] if m["on"]]
    timing = "day_before" if "card" in methods else None
    pay_options = pay_options_for(price_cents=claims["$"], methods=methods, card_timing=timing, takes_cards="card" in methods)
    terms = await provider_terms(db, claims["p"])
    starts = datetime.fromisoformat(claims["s"])
    charge_at = clock.iso(clock.from_ms(clock.ms(starts) - terms["cancelWindowHours"] * 3_600_000)) if timing == "day_before" and claims["$"] > 0 else None
    policy = await repo.provider_cancel_policy(db, claims["p"])
    slot_bookable = datetime.fromisoformat(claims["s"]) > (at if at is not None else clock.business_now())
    if actor is not None and slot_bookable and await may_see_payee(db, actor, claims["p"], await provider_user_id(db, claims["p"])):
        pay_how = await prebooking_how_to_pay(
            db,
            claims["p"],
            methods,
            claims["$"],
            pay_note(
                "Paid hitting" if claims["r"] == "hitting" else "Private lesson",
                claims["s"],
                (policy or {}).get("timeZone", "America/Los_Angeles"),
                actor.get("displayName", ""),
            ),
        )
    else:
        pay_how = None
    return {
        "priceCents": claims["$"],
        "payOptions": pay_options,
        "suggestedMethod": await suggested_method(db, [o["method"] for o in pay_options], user_id=actor["userId"], provider_id=claims["p"])
        if actor is not None
        else None,
        "credits": await credit_balance(db, actor["userId"], claims["p"], {"kind": claims["r"], "durationMinutes": claims["m"]})
        if actor is not None and claims["$"] > 0
        else 0,
        "bookable": slot_bookable,
        "chargeAt": charge_at,
        "cancelWindowHours": terms["cancelWindowHours"],
        "lateCancelFeePct": terms["lateCancelFeePct"],
        "termsVersion": slot_terms_version(terms["cancelWindowHours"], terms["lateCancelFeePct"], claims["$"], claims["m"], timing),
        "terms": pay_terms_sentences(
            {
                "priceCents": claims["$"],
                "windowHours": (policy or {}).get("windowHours", 24),
                "feePct": (policy or {}).get("feePct", 50),
                "startsAt": claims["s"],
                "nowMs": None,
                "cardTiming": timing,
                "coachName": (policy or {}).get("coachName", ""),
                "timeZone": (policy or {}).get("timeZone", "America/Los_Angeles"),
                "methods": [o["method"] for o in pay_options],
                "kind": claims["r"],
            }
        ),
        "howToPay": pay_how,
    }
