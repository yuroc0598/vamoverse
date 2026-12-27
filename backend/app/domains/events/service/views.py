from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock, numbers
from app.core.db import Db, maybe_one
from app.domains.events.repo import views as repo
from app.domains.events.service import events as events_svc
from app.domains.events.service import view_calc as calc
from app.domains.events.service.eligibility import INELIGIBLE_MESSAGES
from app.domains.events.service.eligibility import eligibility_for as eligibility_for
from app.shared import events_format as fmt
from app.shared import format as money
from app.shared import time as time
from app.shared.wording import COHOST_POWERS_COPY, OPTION_SEATS_COPY

if TYPE_CHECKING:
    from app.domains.events.types import (
        EventCard,
        EventDayView,
        EventHostView,
        EventOptionView,
        EventPermissions,
        EventRow,
        EventSpan,
        EventView,
        EventWaiver,
        HostAccess,
        HostRow,
        IdRow,
        Limits,
        LimitSource,
        PublicHost,
        RawOptionRow,
        SignupCounts,
        SignupState,
    )


def closed_message(event: EventRow, reason: str) -> str:
    return fmt.no_days_text(event["title"]) if reason == "cancelled" else INELIGIBLE_MESSAGES[reason]


async def host_access(db: Db, event_id: str, user_id: str) -> HostAccess | None:
    return await maybe_one(db, repo.HOST_ACCESS_SQL, [event_id, user_id])


def permissions_for(access: HostAccess | None, event: EventRow, has_signups: bool) -> EventPermissions:
    none: EventPermissions = {
        "canViewSignups": False,
        "canEditEvent": False,
        "canEditWaiver": False,
        "canPublish": False,
        "canCancel": False,
        "canDelete": False,
        "canManageHosts": False,
        "canManageMoney": False,
        "canMove": False,
        "canWithdraw": False,
        "canAttendance": False,
        "canMessage": False,
        "canExport": False,
        "canRunDraw": False,
        "canScore": False,
    }
    if access is None or access["status"] != "accepted":
        return none
    live = event["status"] == "draft" or event["status"] == "published"
    match = event["kind"] == "match"
    helper: EventPermissions = {
        **none,
        "canViewSignups": True,
        "canMove": live,
        "canWithdraw": live and match,
        "canAttendance": True,
        "canMessage": True,
        "canExport": True,
        "canRunDraw": live and match,
        "canScore": live and match,
    }
    if access["role"] != "creator":
        return helper
    return {
        **helper,
        "canEditEvent": live,
        "canEditWaiver": live,
        "canPublish": event["status"] == "draft",
        "canCancel": event["status"] == "published",
        "canDelete": event["status"] == "draft" or (event["status"] != "completed" and not has_signups),
        "canManageHosts": live,
        "canManageMoney": True,
    }


async def list_hosts(db: Db, event_id: str, *, accepted_only: bool | None = None) -> list[EventHostView]:
    rows = await db.query(repo.list_hosts_sql(accepted_only=bool(accepted_only)), [event_id])
    return [host_view(r) for r in rows]


def host_view(r: HostRow) -> EventHostView:
    if r["status"] == "accepted" or r["status"] == "pending_host_approval":
        return {
            "hostId": r["hostId"],
            "userId": r["userId"],
            "name": r["userName"] if r["userName"] is not None else calc.mask_contact(r["email"], r["phone"]),
            "slug": r["slug"],
            "role": r["role"],
            "status": r["status"],
        }
    return {
        "hostId": r["hostId"],
        "userId": None,
        "name": calc.mask_contact(r["email"], r["phone"]),
        "slug": None,
        "role": r["role"],
        "status": r["status"],
    }


async def public_hosts(db: Db, event_id: str) -> list[PublicHost]:
    return [{"name": h["name"], "slug": h["slug"]} for h in await list_hosts(db, event_id, accepted_only=True)]


async def to_event_view(db: Db, e: EventRow, span: EventSpan | None = None, days: list[EventDayView] | None = None) -> EventView:
    if span is None:
        span = await events_svc.event_span(db, e["id"])
    live_sessions = [(d["date"], d["startsAt"]) for d in days or [] if d["status"] == "scheduled"]
    return {
        "id": e["id"],
        "kind": e["kind"],
        "status": e["status"],
        "title": e["title"],
        "description": e["description"],
        "audience": e["audience"],
        "timezone": e["timezone"],
        "courtId": e["courtId"],
        "locationName": e["locationName"],
        "locationAddress": e["locationAddress"],
        "locationNote": e["locationNote"],
        "methods": e["methods"],
        "capacity": e["capacity"],
        "ageMin": e["ageMin"],
        "ageMax": e["ageMax"],
        "level": calc.level_of(e),
        "signupDeadline": e["signupDeadline"],
        "refund": {"fullRefundDaysBefore": e["refundFullDaysBefore"], "lateRefundPct": e["lateRefundPct"]},
        "refundSummary": "Free: cancel any time." if not e["methods"] else fmt.refund_rule_label(e["refundFullDaysBefore"], e["lateRefundPct"]),
        "listed": e["listed"],
        "cancelReason": e["cancelReason"],
        "startDate": span["startDate"] if span else None,
        "endDate": span["endDate"] if span else None,
        "daysLabel": fmt.event_session_label(live_sessions, e["timezone"]) if live_sessions else None,
        "pricing": {"mode": e["pricingMode"], "pricePerDayCents": e["pricePerDayCents"]},
        "bring": e["bring"],
    }


async def list_days(db: Db, event_id: str) -> list[EventDayView]:
    days = await db.query(repo.LIST_DAYS_SQL, [event_id, clock.business_now()])
    [tz] = await db.query(repo.EVENT_TIMEZONE, [event_id])
    counts: dict[str, int] = {}
    for day in days:
        counts[day["date"]] = counts.get(day["date"], 0) + 1
    for day in days:
        day["movedFrom"] = (
            {"startsAt": day.pop("fromStartsAt"), "endsAt": day.pop("fromEndsAt"), "place": day.pop("fromPlace")} if day["fromStartsAt"] is not None else None
        )
        day["sessionLabel"] = (
            time.format_date_time(day["startsAt"], tz["timezone"], {"weekday": None, "month": None, "day": None, "hour": "numeric", "minute": None})
            if counts[day["date"]] > 1
            else None
        )
    return days


async def list_options(
    db: Db, event: EventRow, days: list[EventDayView] | None = None, freed_day_ids: set[str] | None = None, now: datetime | None = None
) -> list[EventOptionView]:
    day_list = days if days is not None else await list_days(db, event["id"])
    rows = await db.query(repo.LIST_OPTIONS_SQL, [event["id"]])
    return option_views(event, day_list, rows, freed_day_ids, now)


def option_views(
    event: EventRow,
    day_list: list[EventDayView],
    rows: list[RawOptionRow],
    freed_day_ids: set[str] | None = None,
    now: datetime | None = None,
) -> list[EventOptionView]:
    out = []
    held = [d["date"] for d in day_list if d["status"] == "scheduled"]
    twice = {day for day in held if held.count(day) > 1}
    for o in rows:
        terms = calc.option_terms(o, day_list, event, freed_day_ids, now)
        base = terms["base"]
        current = terms["currentPriceCents"]
        early_until = o["earlyUntil"]
        early = o["earlyPriceCents"] is not None and base == o["earlyPriceCents"] and base != o["priceCents"]
        if current <= 0:
            price_text = "Free"
        elif early_until is not None and early:
            after_price = max(0, o["priceCents"] - numbers.round_half_up(o["priceCents"] / max(1, len(o["dayIds"]))) * terms["cancelledDays"])
            price_text = f"{money.format_money(current)} early bird until {fmt.short_date(early_until)} (then {money.format_money(after_price)})"
        else:
            price_text = money.format_money(current)
        covered = [d for d in day_list if d["id"] in o["dayIds"] and d["status"] == "scheduled"]
        shown_label = fmt.refresh_option_label(o["label"], len(covered))
        days_text = fmt.option_days_text(
            [d["date"] for d in covered],
            shown_label,
            sessions=[(d["date"], d["startsAt"]) for d in covered],
            time_zone=event["timezone"],
            shared_dates=twice,
        )
        seats_text = fmt.option_seats_text(terms["seatsLeft"], o["waiting"])
        full = terms["seatsLeft"] <= 0
        out.append(
            {
                "id": o["id"],
                "label": o["label"],
                "priceCents": o["priceCents"],
                "earlyPriceCents": o["earlyPriceCents"],
                "earlyUntil": o["earlyUntil"],
                "currentPriceCents": current,
                "priceText": price_text,
                "capacity": o["capacity"] if o["capacity"] is not None else (event["capacity"] if event["capacity"] is not None else 0),
                "groupCapacity": o["capacity"],
                "dayIds": o["dayIds"],
                "seatsLeft": terms["seatsLeft"],
                "waitlistCount": o["waiting"],
                "full": full,
                "dayCount": terms["dayCount"],
                "perDayCents": terms["perDayCents"],
                "daysText": days_text,
                "seatsText": seats_text,
                "summary": " · ".join(x for x in [days_text, "Free" if current <= 0 else money.format_money(current), seats_text] if x),
                "line": " · ".join(x for x in [shown_label, days_text, price_text, seats_text] if x),
                "publicLine": " · ".join(x for x in [shown_label, days_text, price_text, OPTION_SEATS_COPY["fullJoin"] if full else seats_text] if x),
                "division": calc.to_division(o),
            }
        )
    return out


def limits_for(e: LimitSource, option: EventOptionView) -> Limits:
    d = option["division"]
    if not d:
        return {**e, "gender": None, "drawMade": False, "doubles": False}

    def narrow(a: float | None, b: float | None, pick: Callable[[float, float], float]) -> float | None:
        return b if a is None else (a if b is None else pick(a, b))

    level = d.get("level")
    return {
        "audience": e["audience"],
        "ageMin": narrow(e["ageMin"], d["ageMin"], max),
        "ageMax": narrow(e["ageMax"], d["ageMax"], min),
        "levelSystem": level["system"] if level else e["levelSystem"],
        "levelMin": level["min"] if level else e["levelMin"],
        "levelMax": level["max"] if level else e["levelMax"],
        "levelTiers": level["tiers"] if level else e["levelTiers"],
        "requireLinkedRating": level["requireLinkedRating"] if level else e["requireLinkedRating"],
        "gender": d["gender"],
        "drawMade": d["drawStatus"] != "none",
        "doubles": d["format"] == "doubles",
    }


async def current_waiver(db: Db, event_id: str) -> EventWaiver | None:
    return await maybe_one(db, repo.CURRENT_WAIVER_SQL, [event_id])


def signup_state(e: EventRow, first_starts_at: datetime | None, now: int | None = None, *, ignore_deadline: bool | None = None) -> SignupState:
    if e["status"] == "cancelled":
        return {"open": False, "reason": "cancelled"}
    if e["status"] != "published":
        return {"open": False, "reason": "not_published"}
    at = clock.ms(clock.business_now()) if now is None else now
    if first_starts_at is None:
        return {"open": False, "reason": "cancelled"}
    if clock.ms(first_starts_at) <= at:
        return {"open": False, "reason": "started"}
    if not ignore_deadline and e["signupDeadline"] is not None and clock.ms(e["signupDeadline"]) <= at:
        return {"open": False, "reason": "deadline_passed"}
    return {"open": True, "reason": None}


async def event_from_prices(db: Db, events: list[IdRow], now: datetime | None = None) -> dict[str, int]:
    if not events:
        return {}
    ids = [e["id"] for e in events]
    days, options = await asyncio.gather(
        db.query(repo.EVENT_FROM_PRICES_DAYS_SQL, [ids]),
        db.query(repo.EVENT_FROM_PRICES_OPTIONS_SQL, [ids]),
    )
    by_event = {e["id"]: {"event": e, "days": [], "options": []} for e in events}
    for d in days:
        by_event[d["eventId"]]["days"].append(d)
    for o in options:
        by_event[o["eventId"]]["options"].append(o)
    return {
        event_id: calc.price_from([calc.option_terms(o, group["days"], group["event"], None, now) for o in group["options"]])
        for event_id, group in by_event.items()
    }


async def to_event_card(db: Db, e: EventRow, now: datetime | None = None) -> EventCard:
    span = await events_svc.event_span(db, e["id"])
    days = await list_days(db, e["id"])
    options = await list_options(db, e, days, None, now)
    hosts = await public_hosts(db, e["id"])
    return _card(e, span, options, hosts, days, now)


async def to_event_cards(db: Db, rows: list[EventRow], now: datetime | None = None) -> list[EventCard]:
    return [card for card, _ in await _event_cards(db, rows, now)]


async def to_event_cards_with_options(db: Db, rows: list[EventRow], now: datetime | None = None) -> list[tuple[EventCard, list[EventOptionView]]]:
    return await _event_cards(db, rows, now)


async def _event_cards(db: Db, rows: list[EventRow], now: datetime | None = None) -> list[tuple[EventCard, list[EventOptionView]]]:
    ids = [e["id"] for e in rows]
    spans, day_rows, option_rows, host_rows = await asyncio.gather(
        events_svc.event_spans(db, ids),
        db.query(repo.LIST_DAYS_MANY_SQL, [ids, clock.business_now()]),
        db.query(repo.LIST_OPTIONS_MANY_SQL, [ids]),
        db.query(repo.list_hosts_many_sql(accepted_only=True), [ids]),
    )
    days_by: dict[str, list[EventDayView]] = {}
    for d in day_rows:
        days_by.setdefault(d["eventId"], []).append(d)
    options_by: dict[str, list[RawOptionRow]] = {}
    for o in option_rows:
        options_by.setdefault(o["eventId"], []).append(o)
    hosts_by: dict[str, list[PublicHost]] = {}
    for h in host_rows:
        view = host_view(h)
        hosts_by.setdefault(h["eventId"], []).append({"name": view["name"], "slug": view["slug"]})
    out: list[tuple[EventCard, list[EventOptionView]]] = []
    for e in rows:
        options = option_views(e, days_by.get(e["id"], []), options_by.get(e["id"], []), None, now)
        out.append((_card(e, spans.get(e["id"]), options, hosts_by.get(e["id"], []), days_by.get(e["id"], []), now), options))
    return out


def _card(
    e: EventRow, span: EventSpan | None, options: list[EventOptionView], hosts: list[PublicHost], days: list[EventDayView], now: datetime | None
) -> EventCard:
    state = signup_state(e, span["firstStartsAt"] if span else None, clock.ms(now) if now is not None else None)
    spots_left = max(o["seatsLeft"] for o in options) if options else 0
    level = calc.level_of(e)
    division_levels = [o["division"]["level"] for o in options if o["division"] and o["division"]["level"]]
    levels = division_levels if e["kind"] == "match" and division_levels else ([level] if level else [])
    live_sessions = [(d["date"], d["startsAt"]) for d in days if d["status"] == "scheduled"]
    return {
        "id": e["id"],
        "kind": e["kind"],
        "status": e["status"],
        "title": e["title"],
        "hosts": hosts,
        "timezone": e["timezone"],
        "startDate": span["startDate"] if span else None,
        "endDate": span["endDate"] if span else None,
        "daysLabel": fmt.event_session_label(live_sessions, e["timezone"]) if live_sessions else None,
        "firstStartsAt": span["firstStartsAt"] if span else None,
        "dayCount": span["dayCount"] if span else 0,
        "locationName": e["locationName"],
        "audience": e["audience"],
        "ageMin": e["ageMin"],
        "ageMax": e["ageMax"],
        "levels": levels,
        "methods": e["methods"],
        "priceFromCents": calc.price_from(options),
        "spotsLeft": spots_left if e["kind"] == "camp" else None,
        "full": spots_left <= 0,
        "waitlistOpen": state["open"],
        "signupDeadline": e["signupDeadline"],
        "open": state["open"] and spots_left > 0,
    }


def cohost_powers_text(kind: str, inviter: str) -> str:
    return COHOST_POWERS_COPY["match" if kind == "match" else "camp"].replace("{inviter}", inviter)


async def signup_count(db: Db, event_id: str) -> SignupCounts:
    row = await maybe_one(db, repo.SIGNUP_COUNT_SQL, [event_id])
    return {
        "confirmed": row["confirmed"] if row else 0,
        "held": row["held"] if row else 0,
        "waitlisted": row["waitlisted"] if row else 0,
        "owedCents": row["owed"] if row else 0,
        "any": (row["any"] if row else 0) > 0,
    }
