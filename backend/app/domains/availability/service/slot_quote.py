from datetime import datetime

from app.core import clock
from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.types import Actor
from app.domains.availability.service.slot_token import read_slot
from app.domains.availability.types import SlotQuote
from app.domains.bookings.service.invite_texts import suggested_method
from app.domains.packages.service.packages import credit_balance
from app.domains.payments.service.payhow import get_paid, pay_options_for
from app.shared.types import PayMethod


async def slot_quote(db: Db, actor: Actor | None, slot_token: str, at: datetime | None = None) -> SlotQuote:
    claims = read_slot(slot_token)
    if claims is None:
        raise fail.conflict("That time was just taken. Pick another time.", {"reason": "time_unavailable", "nextAvailableDate": None})
    paid = await get_paid(db, claims["p"])
    methods: list[PayMethod] = [m["method"] for m in paid["methods"] if m["on"]]
    pay_options = pay_options_for(
        price_cents=claims["$"], methods=methods, card_timing="at_booking" if "card" in methods else None, takes_cards="card" in methods
    )
    return {
        "priceCents": claims["$"],
        "payOptions": pay_options,
        "suggestedMethod": await suggested_method(db, [o["method"] for o in pay_options], user_id=actor["userId"], provider_id=claims["p"])
        if actor is not None
        else None,
        "credits": await credit_balance(db, actor["userId"], claims["p"], {"kind": claims["r"], "durationMinutes": claims["m"]})
        if actor is not None and claims["$"] > 0
        else 0,
        "bookable": datetime.fromisoformat(claims["s"]) > (at if at is not None else clock.business_now()),
    }
