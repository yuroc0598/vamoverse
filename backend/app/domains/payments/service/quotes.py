from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import text as textmod
from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.service.players import list_family, require_managed_player
from app.domains.accounts.types import Actor
from app.domains.bookings.service.family import quote_ask, repeat_sessions
from app.domains.bookings.service.payment_scope import is_per_lesson
from app.domains.events.service.events import get_event_row, refuse_unfinished_pricing
from app.domains.events.service.views import list_options
from app.domains.payments.schemas import QuoteWish
from app.domains.schedule.service.sessions import require_session
from app.shared.fees import processing_fee_cents
from app.shared.format import format_money, name_list
from app.shared.wording import FEE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import QuoteAsk
    from app.domains.payments.schemas import Quote


async def quote_order(db: Db, actor: Actor | None, wish: QuoteWish) -> Quote:
    family = await list_family(db, actor) if actor else []
    by_id = {p["id"]: p for p in family}

    def name_of(player_id: str | None) -> str:
        parts = textmod.split_words((by_id.get(player_id or "") or {}).get("displayName", ""))
        return parts[0] if parts else ""

    per_kid: QuoteAsk | None = None
    lines: list[dict[str, Any]]
    lesson_fees: int | None = None
    if wish.session_id:
        session: Any = await require_session(db, wish.session_id)
        ids = wish.player_ids or [None]
        lines = [{"name": name_of(player_id) if player_id else "", "cents": session["priceCents"]} for player_id in ids]
        separate = is_per_lesson(session)
        if separate:
            lesson_fees = len(ids) * processing_fee_cents(session["priceCents"])
        if actor and wish.player_ids:
            players = [await require_managed_player(db, actor, player_id) for player_id in wish.player_ids]
            per_kid = await quote_ask(db, session, players, await repeat_sessions(db, session, wish.repeat.until_date) if wish.repeat else None)
            lines = [
                {
                    "name": name_of(p["playerId"]),
                    "cents": sum(per_kid["pricesByPlayer"][p["playerId"] or ""]) if separate else session["priceCents"] * p["lessons"],
                }
                for p in per_kid["players"]
                if p["lessons"] > 0
            ]
            if separate:
                lesson_fees = sum(processing_fee_cents(cents) for prices in per_kid["pricesByPlayer"].values() for cents in prices)
    elif wish.event_id:
        event: Any = await get_event_row(db, wish.event_id)
        if not event:
            raise fail.not_found("Event")
        refuse_unfinished_pricing(event)
        options = await list_options(db, event)
        entries = wish.entries or []
        if not entries:
            raise fail.bad_request("Pick who’s playing.", {"reason": "players_required", "field": "entries"})
        by_option = {o["id"]: o for o in options}
        lines = [{"name": name_of(e.player_id), "cents": by_option.get(e.option_id, {}).get("currentPriceCents", 0)} for e in entries]
    else:
        raise fail.bad_request("Pick a time or a camp.", {"reason": "target_required"})
    price = sum(line["cents"] for line in lines)
    fee = (lesson_fees if lesson_fees is not None else processing_fee_cents(price)) if wish.method == "card" else 0
    named = all(line["name"] for line in lines)
    return {
        "playersText": name_list([line["name"] for line in lines]) if named else "",
        "lines": [{"label": line["name"], "amountText": format_money(line["cents"])} for line in lines] if named else [],
        "feeText": f"{FEE_COPY['processingFee']} {format_money(fee)}" if fee else None,
        "totalText": format_money(price + fee),
        "totalCents": price + fee,
        "players": per_kid["players"] if per_kid else [],
        "ask": per_kid["ask"] if per_kid else None,
        "notes": per_kid["notes"] if per_kid else [],
        "repeatText": per_kid["repeatText"] if per_kid else None,
    }
