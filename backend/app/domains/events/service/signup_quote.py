from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.events.service.cancel_quote import free_terms_for
from app.domains.events.service.events import get_event_row
from app.domains.events.service.quote_snapshots import signup_cancel_snapshot, snapshot_version
from app.domains.events.service.refunds import refund_settings_for, registration_owed
from app.domains.events.service.registration_records import get_registration
from app.domains.events.service.views import list_days

if TYPE_CHECKING:
    from app.domains.events.types import RegistrationRow, SignupCurrentQuote, SignupQuoteDay


async def current_signup_quote(t: Db, registration_id: str) -> SignupCurrentQuote | None:
    reg: RegistrationRow | None = await get_registration(t, registration_id)
    if reg is None:
        return None
    event = await get_event_row(t, reg["eventId"])
    if event is None:
        return None
    full_days, late_pct = refund_settings_for(event, reg)
    free_until, _because, _started = await free_terms_for(t, event, reg)
    covered = set(reg["dayIds"])
    days: list[SignupQuoteDay] = [
        {"dayId": d["id"], "startsAt": d["startsAt"], "status": d["status"]} for d in await list_days(t, event["id"]) if d["id"] in covered
    ]
    return {
        "registrationId": reg["id"],
        "status": reg["status"],
        "version": snapshot_version(await signup_cancel_snapshot(t, event, [reg])),
        "amountCents": registration_owed(reg),
        "priceCents": reg["priceCents"],
        "fullDaysBefore": full_days,
        "latePct": late_pct,
        "freeUntil": free_until,
        "days": days,
        "children": [{"playerId": reg["playerId"] or "", "name": reg["playerName"]}],
    }
