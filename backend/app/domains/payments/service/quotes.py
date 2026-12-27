from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core import text as textmod
from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.service.players import list_family, require_managed_player
from app.domains.accounts.types import Actor
from app.domains.bookings.repo import queries as queries_repo
from app.domains.bookings.service.family import quote_ask, repeat_sessions
from app.domains.bookings.service.payment_scope import is_per_lesson
from app.domains.bookings.service.request_versions import iso as iso_at
from app.domains.bookings.service.sent import can_book_now, may_see_payee, prebooking_how_to_pay
from app.domains.events.service.events import get_event_row, refuse_unfinished_pricing
from app.domains.events.service.views import list_options
from app.domains.payments.schemas import QuoteWish
from app.domains.payments.service.direct import pay_note, pay_note_many
from app.domains.payments.service.orders import fee_shares
from app.domains.payments.service.quote_core import (
    MoneyQuote,
    MoneyQuoteCheck,
    MoneyQuoteInputs,
    build_money_quote,
    check_money_quote,
    money_quote_version,
    verify_checkout_quote,
)
from app.domains.schedule.service.sessions import require_session
from app.shared.fees import processing_fee_cents
from app.shared.format import format_money, name_list
from app.shared.time import format_date_time
from app.shared.wording import FEE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import QuoteAsk
    from app.domains.payments.schemas import Quote

__all__ = ["MoneyQuote", "MoneyQuoteCheck", "MoneyQuoteInputs", "build_money_quote", "check_money_quote", "money_quote_version", "verify_checkout_quote"]


def _lesson_fee_total(per_kid: QuoteAsk, session: Any, repeat: bool, card: bool) -> int:
    if repeat:
        return _repeat_date_fees(per_kid, session, card)
    return sum(processing_fee_cents(cents) for prices in per_kid["pricesByPlayer"].values() for cents in prices)


def _repeat_date_fees(per_kid: QuoteAsk, session: Any, card: bool) -> int:
    window = int(session.get("cancelWindowHours") or 0)
    now = clock.business_now()
    total = 0
    by_date: dict[str, list[Any]] = {}
    for p in per_kid["players"]:
        for d in p["dates"]:
            if d["status"] != "book" or not card:
                d["feeCents"] = 0
                d["chargeAt"] = None
                continue
            by_date.setdefault(d["sessionId"] or "", []).append(d)
    for dates in by_date.values():
        shares = fee_shares([d["priceCents"] for d in dates])
        for d, share in zip(dates, shares, strict=True):
            d["feeCents"] = share
            total += share
            at = datetime.fromisoformat(d["startsAt"]) - timedelta(hours=window) if d["startsAt"] else None
            d["chargeAt"] = None if at is None or clock.ms(at) <= clock.ms(now) else iso_at(at)
            d["cardTiming"] = "day_before"
    return total


def _quote_note(session: Any, lines: list[dict[str, Any]], per_kid: QuoteAsk | None, actor: Actor | None, named: bool) -> str:
    if per_kid is None:
        first = lines[0]["name"] if named and lines else (actor or {}).get("displayName", "")
        return pay_note(session["title"], session["startsAt"], session["timezone"], first)
    seen: set[str | None] = set()
    note_dates = []
    for p in per_kid["players"]:
        for d in p["dates"]:
            if d["status"] == "book" and d["startsAt"] and d["sessionId"] not in seen:
                seen.add(d["sessionId"])
                note_dates.append(format_date_time(d["startsAt"], session["timezone"], {"weekday": None, "hour": None, "minute": None}))
    return pay_note_many(session["title"], note_dates, [line["name"] for line in lines])


async def quote_order(db: Db, actor: Actor | None, wish: QuoteWish) -> Quote:
    family = await list_family(db, actor) if actor else []
    by_id = {p["id"]: p for p in family}

    def name_of(player_id: str | None) -> str:
        parts = textmod.split_words((by_id.get(player_id or "") or {}).get("displayName", ""))
        return parts[0] if parts else ""

    per_kid: QuoteAsk | None = None
    session: Any = None
    lines: list[dict[str, Any]]
    lesson_fees: int | None = None
    if wish.session_id:
        session = await require_session(db, wish.session_id)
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
                    "cents": sum(per_kid["pricesByPlayer"][p["playerId"] or ""]) if (separate or wish.repeat) else session["priceCents"] * p["lessons"],
                }
                for p in per_kid["players"]
                if p["lessons"] > 0
            ]
            if separate or wish.repeat:
                lesson_fees = _lesson_fee_total(per_kid, session, wish.repeat is not None, wish.method == "card")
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
    quoted = [by_id[player_id] for player_id in (wish.player_ids or []) if player_id in by_id]
    mine_rows = await db.query(queries_repo.SESSION_MINE, [session["id"], actor.get("userId")]) if session is not None and actor else []
    if (
        session is not None
        and await may_see_payee(db, actor, session["providerId"], session["providerUserId"])
        and await can_book_now(db, session, quoted or family, [r["status"] for r in mine_rows])
    ):
        pay_how = await prebooking_how_to_pay(
            db,
            session["providerId"],
            session["methods"],
            price + fee,
            _quote_note(session, lines, per_kid, actor, named),
            wish.method,
        )
    else:
        pay_how = None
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
        "onceIn": per_kid["onceIn"] if per_kid else None,
        "repeatVersion": per_kid["repeatVersion"] if per_kid else None,
        "howToPay": pay_how,
    }
