from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db
from app.domains.events.service.registration_records import HOLD_MS, OFFER_MS
from app.domains.events.service.views import current_waiver, list_days

if TYPE_CHECKING:
    from datetime import datetime

    from app.domains.events.types import EventOptionView, EventRow, EventSpan, RegistrationRow


def card_only(event: EventRow, price_cents: int) -> bool:
    return price_cents > 0 and event["takesCards"] and list(event["methods"]) == ["card"]


async def waiver_agreed(t: Db, event: EventRow, reg: RegistrationRow) -> bool:
    waiver = await current_waiver(t, event["id"])
    return waiver is None or reg.get("waiverId") == waiver["id"]


async def own_span(t: Db, event: EventRow, option: EventOptionView) -> tuple[int, int] | None:
    days = [d for d in await list_days(t, event["id"]) if d["id"] in option["dayIds"] and d["status"] == "scheduled"]
    return (min(clock.ms(d["startsAt"]) for d in days), max(clock.ms(d["endsAt"]) for d in days)) if days else None


async def offer_end(t: Db, event: EventRow, option: EventOptionView, span: EventSpan) -> datetime:
    now = clock.ms(clock.business_now())
    last = clock.ms(span["firstStartsAt"])
    own = await own_span(t, event, option) if last <= now else None
    if own is not None:
        last = own[0] if own[0] > now else own[1]
    return clock.from_ms(min(last, max(now + HOLD_MS, min(now + OFFER_MS, last - 3_600_000))))


def signed_up_once(reg: RegistrationRow) -> bool:
    return reg["payMethod"] is not None or reg.get("waitlistedAt") is not None
