from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any

from app.core.db import Db
from app.domains.bookings.repo import booking_updates as repo
from app.domains.bookings.service.booking_updates_waitlist import _parties, _update, several_item
from app.shared import format
from app.shared.events_format import lesson_days_text
from app.shared.format_groups import name_list
from app.shared.names import each_person, first_name
from app.shared.wording import PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import BookingLite
    from app.domains.chat.types import PostUpdateInput
    from app.shared.types import SentMethod


async def lesson_days(t: Db, sessions: Sequence[Mapping[str, Any]]) -> list[tuple[Any, bool]]:
    days = []
    for s in sessions:
        [same_date] = await t.query(repo.SIBLING_SESSION_COUNT_SQL, [s.get("id")])
        days.append((s["startsAt"], same_date["n"] > 1))
    return days


async def bill_item_for_bookings(t: Db, bookings: Sequence[BookingLite], sessions: Sequence[Mapping[str, Any]]) -> str:
    years = {r["id"]: r["birthYear"] for r in await t.query(repo.BILL_KIDS, [[b.get("playerId") for b in bookings if b.get("playerId")]])}
    ordered = sorted(
        ((b.get("playerId"), first_name(b.get("playerName", ""))) for b in bookings),
        key=lambda p: (years.get(p[0]) or 9999, p[1]),
    )
    kids = each_person(ordered)
    title = re.sub(r"\s*\([^)]*\)", "", sessions[0].get("title", "")).strip()
    dates = lesson_days_text(await lesson_days(t, sessions), sessions[0].get("timezone", ""))
    if len(kids) > 1:
        return f"{name_list(kids)} · {title}, {dates}"
    info = await _parties(t, bookings[0])
    return f"{several_item(sessions[0].get('kind'), title, info['kid'], info['isJunior'])}, {dates}"


async def post_bill_sent_update(
    t: Db, bookings: Sequence[BookingLite], sessions: Sequence[Mapping[str, Any]], amount_cents: int, method: SentMethod, stamp_ms: int
) -> bool:
    info = await _parties(t, bookings[0])
    payload: PostUpdateInput = {
        "kind": "payment_sent",
        "eventKey": f"payment_sent:{bookings[0]['id']}:{stamp_ms}",
        "actor": "family",
        "target": {"direct": {"providerId": sessions[0]["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": await bill_item_for_bookings(t, bookings, sessions),
            "amount": format.format_money(amount_cents),
            "method": PAY_METHOD_LABELS[method],
            "coach": first_name(sessions[0].get("providerName", "")),
        },
        "subject": {"type": "booking", "id": bookings[0]["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_bill_received_update(t: Db, bookings: Sequence[BookingLite], sessions: Sequence[Mapping[str, Any]], amount_cents: int, receipt_id: str) -> bool:
    info = await _parties(t, bookings[0])
    payload: PostUpdateInput = {
        "kind": "payment_received",
        "eventKey": f"payment_received:{bookings[0]['id']}:{receipt_id}",
        "actor": "coach",
        "target": {"direct": {"providerId": sessions[0]["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": await bill_item_for_bookings(t, bookings, sessions),
            "amount": format.format_money(amount_cents),
            "coach": first_name(sessions[0].get("providerName", "")),
        },
        "subject": {"type": "booking", "id": bookings[0]["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0
