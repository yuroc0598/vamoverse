from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Literal, TypedDict

from app.core import clock
from app.domains.bookings.service.cancel_quote import quote_version
from app.domains.bookings.service.records import as_dt, pct
from app.shared.fees import processing_fee_cents
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time_display import format_date_time, format_time

if TYPE_CHECKING:
    from app.domains.bookings.types import QuoteTerms
    from app.domains.schedule.types import SessionView

CardTiming = Literal["at_booking", "after_session", "day_before"]


class TermsAsk(TypedDict):
    priceCents: int
    windowHours: int
    feePct: int
    startsAt: datetime | str
    nowMs: int | None
    cardTiming: CardTiming | None
    coachName: str
    timeZone: str
    methods: list[str]
    kind: str | None


def _day_at(at: datetime, time_zone: str) -> str:
    day = format_date_time(at, time_zone, {"hour": None, "minute": None})
    time = format_time(at, time_zone).replace(" ", " ").replace(" ", " ").replace(":00 ", " ", 1)
    return f"{day} at {time}"


def pay_terms_sentences(ask: TermsAsk) -> QuoteTerms:
    price_cents, window_hours, fee_pct = ask["priceCents"], ask["windowHours"], ask["feePct"]
    timing = ask["cardTiming"]
    start_ms = clock.ms(as_dt(ask["startsAt"]))
    free_until_ms = start_ms - max(window_hours, 0) * 3_600_000
    now_ms = ask["nowMs"] if ask["nowMs"] is not None else clock.ms(clock.business_now())
    late = clock.past_cutoff(now_ms, free_until_ms)
    free_until = clock.from_ms(free_until_ms)
    fee = pct(price_cents, fee_pct)
    back = price_cents - fee
    share = ", the full price" if fee_pct == 100 else ", half the price" if fee_pct == 50 else ""
    hours = "1 hour" if window_hours == 1 else f"{window_hours} hours"
    coach = first_name(ask["coachName"])
    card_fee = processing_fee_cents(price_cents)
    total = format_money(price_cents + card_fee)
    fee_line = f" The {format_money(card_fee)} card fee isn’t given back." if card_fee > 0 else ""
    charge_at = free_until if timing == "day_before" and not late else None
    out: QuoteTerms = {
        "cancelWindowHours": window_hours,
        "lateCancelFeePct": fee_pct,
        "chargeAt": charge_at,
        "sentences": {},
    }
    sentences: dict[str, str] = out["sentences"]
    zone = ask["timeZone"]
    noun = "session" if ask["kind"] == "hitting" else "lesson"
    prepaid = ask["kind"] in ("private", "hitting")
    if fee_pct <= 0:
        base = "Free to cancel until it starts."
        for method in ask["methods"]:
            if method == "card":
                if timing == "after_session":
                    sentences[method] = f"{base} Nothing is charged now. {total} is charged after the lesson."
                elif charge_at is not None:
                    sentences[method] = f"{base} Your card is charged {_day_at(charge_at, zone)}."
                else:
                    sentences[method] = f"{base} Your card is charged now."
            elif method in ("venmo", "zelle"):
                sentences[method] = f"{base} Cancel by then and {coach} pays you back."
            elif method == "cash":
                sentences[method] = base
        if prepaid:
            sentences["prepaid"] = f"{base} Cancel by then and you get the prepaid {noun} back."
        return out
    free_lead = "Free to cancel until it starts." if window_hours <= 0 else f"Free to cancel until {hours} before."
    late_lead = f"It’s less than {hours} away, so it can’t be cancelled for free."
    for method in ask["methods"]:
        if method == "card":
            if timing == "after_session":
                sentences[method] = f"{late_lead} " if late else ""
                sentences[method] += f"Nothing is charged now. {total} is charged after the lesson."
            elif late:
                back_part = f"{format_money(back)} back" if back > 0 else "nothing back"
                sentences[method] = f"{late_lead} Your card is charged now. If you cancel: {format_money(fee)} late fee, {back_part}.{fee_line}"
            elif charge_at is not None:
                sentences[method] = (
                    f"{free_lead} Your card is charged {_day_at(charge_at, zone)}, when free cancelling ends."
                    f" If you cancel later, the late fee is {format_money(fee)}{share}.{fee_line}"
                )
            else:
                sentences[method] = f"{free_lead} Your card is charged now. If you cancel later, the late fee is {format_money(fee)}{share}.{fee_line}"
        elif method in ("venmo", "zelle"):
            if late:
                back_part = f"{coach} sends {format_money(back)} back" if back > 0 else "nothing back"
                sentences[method] = f"{late_lead} If you cancel: {format_money(fee)} late fee, {back_part}."
            else:
                sentences[method] = f"{free_lead} Cancel by then and {coach} pays you back. If you cancel later, the late fee is {format_money(fee)}{share}."
        elif method == "cash":
            if late:
                sentences[method] = f"{late_lead} If you cancel, you still owe {format_money(fee)}."
            else:
                sentences[method] = f"{free_lead} If you cancel later, you still owe {format_money(fee)}{share}."
    if prepaid:
        if late:
            sentences["prepaid"] = f"{late_lead} It uses one prepaid {noun} now. If you cancel, it isn’t given back."
        else:
            sentences["prepaid"] = f"{free_lead} Cancel by then and you get the prepaid {noun} back. If you cancel later, it’s used up."
    return out


def session_terms(session: SessionView) -> QuoteTerms:
    return pay_terms_sentences(
        {
            "priceCents": session["priceCents"],
            "windowHours": int(session["cancelWindowHours"]) if session["cancelWindowHours"] is not None else 0,
            "feePct": session["lateCancelFeePct"] if session["lateCancelFeePct"] is not None else 0,
            "startsAt": session["startsAt"],
            "nowMs": None,
            "cardTiming": session.get("cardTiming"),
            "coachName": session.get("providerName", ""),
            "timeZone": session.get("timezone", ""),
            "methods": list(session.get("methods") or []),
            "kind": session.get("kind"),
        }
    )


class ShownSlotTerms(TypedDict):
    windowHours: int
    feePct: int
    priceCents: int
    minutes: int
    timing: str | None


def slot_terms_version(window_hours: int, fee_pct: int, price_cents: int, minutes: int, timing: str | None) -> str:
    core = f"{window_hours}|{fee_pct}|{price_cents}|{minutes}|{timing or '-'}"
    return f"{window_hours}.{fee_pct}.{price_cents}.{minutes}.{timing or '-'}.{quote_version(0, 0, core, None)[:8]}"


def shown_slot_terms(version: str | None) -> ShownSlotTerms | None:
    if not version:
        return None
    parts = version.split(".")
    if len(parts) != 6:
        return None
    try:
        window_hours, fee_pct, price_cents, minutes = (int(parts[i]) for i in range(4))
    except ValueError:
        return None
    core = f"{window_hours}|{fee_pct}|{price_cents}|{minutes}|{parts[4]}"
    if quote_version(0, 0, core, None)[:8] != parts[5]:
        return None
    return {"windowHours": window_hours, "feePct": fee_pct, "priceCents": price_cents, "minutes": minutes, "timing": None if parts[4] == "-" else parts[4]}
