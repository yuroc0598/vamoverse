import re
from datetime import timedelta
from typing import Literal

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.text import fill
from app.domains.calendar.repo import coach_offerings as repo
from app.domains.calendar.service.calendar_text import (
    TAB_KINDS,
    compact_range,
    day_label,
    day_title,
    kind_of,
    lesson_type_of,
    series_text,
    start_year_of,
    time_range_text,
    weekdays_text,
)
from app.domains.calendar.service.coach_week import load_entries, unpaid_by
from app.domains.calendar.service.coach_week_slots import daily_slots
from app.domains.calendar.types import HostedEvent, OfferingCard, OfferingRow, OfferingsAll, OfferingsTab, UpcomingGroup
from app.domains.coaches.service.profile import provider_time_zone
from app.domains.events.service.events import event_rows_by_id
from app.domains.events.service.views import to_event_cards_with_options
from app.domains.schedule.service.series_status import series_statuses
from app.shared import time as time_
from app.shared.events_format import event_date_range, refund_rule_label
from app.shared.format import format_money
from app.shared.wording import (
    CALENDAR_KIND_LABELS,
    CANCEL_RULE_COPY,
    COACH_CALENDAR_COPY,
    EVENT_STATUS_LABELS,
    FIND_CARD_COPY,
    KIND_LABELS,
    OFFERING_FACT_COPY,
    WEEKDAY_LABELS,
)


def free_until_hours(hours: float) -> str:
    if hours > 0:
        return fill(CANCEL_RULE_COPY["freeUntil"], when=f"{hours:g} {'hour' if hours == 1 else 'hours'} before")
    return CANCEL_RULE_COPY["free"]


async def offering_cards(db: Db, rows: list[OfferingRow], time_zone: str, provider_id: str) -> list[OfferingCard]:
    statuses = await series_statuses(db, [o["id"] for o in rows])
    window_row = await maybe_one(db, repo.CANCEL_WINDOW, [provider_id])
    window_hours = window_row["hours"] if window_row and window_row["hours"] is not None else 0
    cards = []
    for o in rows:
        starts_at = time_.zoned_to_utc(o["startDate"], o["startTime"][:5], time_zone)
        ends_at = starts_at + timedelta(minutes=o["durationMinutes"])
        when = weekdays_text(o["repeatWeekdays"]) if o["repeatWeekdays"] is not None else day_label(o["startDate"], time_zone)
        when_text = f"{when} · {time_range_text(starts_at, ends_at, time_zone)}"
        price = format_money(o["priceCents"]) if o["priceCents"] > 0 and len(o["methods"]) else "Free"
        kind = kind_of(o["kind"])
        cancel_text = CANCEL_RULE_COPY["free"] if price == "Free" else free_until_hours(window_hours)
        recurring = bool(o["repeatWeekdays"])
        series = series_text(o) if recurring else None
        free = price == "Free"
        per_player = not free and o["capacity"] > 1
        facts = {
            "capacity": o["capacity"],
            "durationMinutes": o["durationMinutes"],
            "priceCents": None if free else o["priceCents"],
            "perPlayer": per_player,
            "audience": o["audience"],
            "recurring": recurring,
        }
        price_line = fill(OFFERING_FACT_COPY["perPlayer"], price=price) if per_player else price
        single = o["kind"] == "private" or o["kind"] == "hitting"
        if o["everyWeeks"] == 1:
            cadence = OFFERING_FACT_COPY["weekly"]
        elif o["everyWeeks"] == 2:
            cadence = OFFERING_FACT_COPY["everyOtherWeek"]
        else:
            cadence = fill(OFFERING_FACT_COPY["everyNWeeks"], n=str(o["everyWeeks"]))
        group_size = OFFERING_FACT_COPY["twoPlayers"] if o["capacity"] == 2 else fill(OFFERING_FACT_COPY["upTo"], n=str(o["capacity"]))
        days = "/".join(WEEKDAY_LABELS[d] for d in o["repeatWeekdays"] or []) if recurring else None
        if recurring and o["kind"] == "hitting":
            slot_range = compact_range(o["startTime"], o["durationMinutes"] * daily_slots(o["startTime"], o["durationMinutes"], o["slotsPerDay"]))
            hitting_schedule = f"{cadence + ' ' if o['everyWeeks'] > 1 else ''}{days} {slot_range}"
        else:
            hitting_schedule = None
        if single:
            parts: list[str | None] = [fill(OFFERING_FACT_COPY["minutes"], n=str(o["durationMinutes"])), price_line, hitting_schedule]
        else:
            parts = [
                OFFERING_FACT_COPY["groupLesson"],
                OFFERING_FACT_COPY["juniors"] if o["audience"] == "juniors" else None,
                cadence if recurring else None,
                group_size,
                f"{days} {compact_range(o['startTime'], o['durationMinutes'])}" if recurring else None,
                price_line,
            ]
        fact_lines = [" · ".join(p for p in parts if p)]
        display_title = OFFERING_FACT_COPY["private"] if o["kind"] == "private" and text.trim(o["title"]) == KIND_LABELS["private"] else o["title"]
        cards.append(
            {
                "id": o["id"],
                "title": o["title"],
                "displayTitle": display_title,
                "kind": o["kind"],
                "kindLabel": CALENDAR_KIND_LABELS[kind],
                "summary": f"{when_text} · {price}",
                "priceText": price,
                "cancelText": cancel_text,
                "seriesText": series,
                "statusLabel": statuses.get(o["id"]),
                "facts": facts,
                "factLines": fact_lines,
                "cancelLine": re.sub(r"\.\Z", "", cancel_text),
                "whenText": when_text,
            }
        )
    return cards


async def hosted_events(db: Db, user_id: str) -> list[HostedEvent]:
    fixture_time = clock.fixture_business_now()
    rows = await db.query(repo.HOSTED_EVENTS, [user_id, fixture_time])
    rows_by_id = await event_rows_by_id(db, [r["id"] for r in rows])
    present = [r for r in rows if r["id"] in rows_by_id]
    cards_ = await to_event_cards_with_options(db, [rows_by_id[r["id"]] for r in present])
    out = []
    for i, (card, options) in enumerate(cards_):
        r = present[i]
        e = rows_by_id[r["id"]]
        free = not len(e["methods"]) or card["priceFromCents"] <= 0
        varied = len({o["currentPriceCents"] for o in options}) > 1
        if free:
            price_text = "Free"
        elif varied:
            price_text = fill(FIND_CARD_COPY["from"], price=format_money(card["priceFromCents"]))
        else:
            price_text = format_money(card["priceFromCents"])
        when = event_date_range(r["first"], r["last"]) if r["first"] and r["last"] else None
        deadline = clock.from_ms(clock.ms(card["firstStartsAt"]) - e["refundFullDaysBefore"] * 86_400_000) if card["firstStartsAt"] else None
        now_ms = clock.ms(fixture_time) if fixture_time is not None else clock.ms(clock.now())
        if free:
            cancel_text = CANCEL_RULE_COPY["free"]
        elif deadline is not None and clock.ms(deadline) > now_ms:
            cancel_text = fill(CANCEL_RULE_COPY["freeUntil"], when=time_.format_date_time(deadline, e["timezone"], {"hour": None, "minute": None}))
        else:
            cancel_text = refund_rule_label(e["refundFullDaysBefore"], e["lateRefundPct"])
        out.append(
            {
                "past": r["past"],
                "at": r["first"] or "",
                "item": {
                    "id": e["id"],
                    "kind": e["kind"],
                    "kindLabel": CALENDAR_KIND_LABELS["camp" if e["kind"] == "camp" else "tournament"],
                    "title": e["title"],
                    "summary": " · ".join(p for p in [when, price_text] if p),
                    "priceText": price_text,
                    "cancelText": cancel_text,
                    "cancelLine": re.sub(r"\.\Z", "", cancel_text),
                    "statusLabel": None if e["status"] == "published" else EVENT_STATUS_LABELS[e["status"]],
                    "whenText": when,
                },
            }
        )
    return out


async def income_flags(db: Db, offering_ids: list[str], event_ids: list[str]) -> dict[str, set[str]]:
    offerings = {r["id"] for r in await db.query(repo.OFFERING_INCOME, [offering_ids])}
    events = {r["id"] for r in await db.query(repo.EVENT_INCOME, [event_ids])}
    return {"offerings": offerings, "events": events}


async def all_offerings(db: Db, provider_id: str, user_id: str, tab: Literal["lessons", "hitting"]) -> OfferingsAll:
    time_zone = await provider_time_zone(db, provider_id)
    today = time_.today_in(time_zone, clock.business_now())
    rows = await db.query(repo.ALL_OFFERINGS, [provider_id, list(TAB_KINDS[tab]), today, clock.fixture_business_now()])
    cards = await offering_cards(db, rows, time_zone, provider_id)
    hosted = await hosted_events(db, user_id) if tab == "lessons" else []
    income = await income_flags(db, [r["id"] for r in rows], [e["item"]["id"] for e in hosted])
    all_rows = [
        *[
            {
                "past": r["past"],
                "at": f"{r['startDate']} {r['startTime']}",
                "lead": r["kind"] == "private"
                and text.trim(r["title"]) == KIND_LABELS["private"]
                and r["visibility"] != "invite"
                and r["audience"] != "juniors",
                "item": {
                    **cards[i],
                    "type": "offering",
                    "lessonType": lesson_type_of(r["kind"]),
                    "startYear": start_year_of(r["startDate"]),
                    "hasIncome": r["id"] in income["offerings"],
                },
            }
            for i, r in enumerate(rows)
        ],
        *[
            {
                **e,
                "lead": False,
                "item": {
                    **e["item"],
                    "type": "event",
                    "lessonType": "camps",
                    "startYear": start_year_of(e["at"]),
                    "hasIncome": e["item"]["id"] in income["events"],
                },
            }
            for e in hosted
        ],
    ]
    all_rows.sort(key=lambda x: (x["at"], x["item"]["id"]))
    open_rows = [x for x in all_rows if not x["past"]]
    return {
        "current": [x["item"] for x in open_rows if x["lead"]] + [x["item"] for x in open_rows if not x["lead"]],
        "past": [x["item"] for x in reversed([x for x in all_rows if x["past"]])],
    }


async def offerings_tab(db: Db, provider_id: str, user_id: str, tab: Literal["lessons", "hitting"], schedule: Literal["weekly", "once"]) -> OfferingsTab:
    time_zone = await provider_time_zone(db, provider_id)
    fixture_time = clock.fixture_business_now()
    today = time_.today_in(time_zone, fixture_time if fixture_time is not None else clock.now())
    kinds = TAB_KINDS[tab]
    weekly = schedule == "weekly"
    entries = [
        e
        for e in await load_entries(db, provider_id, user_id, today, time_.add_days(today, 13), time_zone)
        if e["offeringKind"] and e["offeringKind"] in kinds and e["weekly"] == weekly
    ][:30]
    upcoming: list[UpcomingGroup] = []
    for e in entries:
        last = upcoming[-1] if upcoming else None
        if last and last["date"] == e["date"]:
            last["items"].append(e["item"])
        else:
            upcoming.append({"date": e["date"], "title": day_title(e["date"], today, time_zone), "items": [e["item"]]})
    rows = await db.query(repo.OFFERINGS_TAB, [provider_id, list(kinds), weekly, today, fixture_time])
    shown = set() if weekly else {e["offeringId"] for e in entries if not e["item"]["cancelled"]}
    offerings = await offering_cards(db, [o for o in rows if o["id"] not in shown], time_zone, provider_id)
    noun = "paid hitting times" if tab == "hitting" else "lessons"
    return {
        "upcoming": upcoming,
        "offerings": offerings,
        "upcomingEmpty": COACH_CALENDAR_COPY["nothingComingUp"],
        "offeringsEmpty": None if (not weekly and upcoming) else f"No {'weekly' if weekly else 'one-time'} {noun} yet.",
        "emptyText": None if (upcoming or offerings) else (f"No weekly {noun} yet." if weekly else f"No one-time {noun} coming up."),
        "addLabel": "Add paid hitting times" if tab == "hitting" else "Add a lesson",
    }


async def not_paid_players(db: Db, provider_id: str) -> int:
    unpaid = await unpaid_by(db, provider_id, clock.fixture_business_now())
    return len({name for m in (*unpaid["sessions"].values(), *unpaid["events"].values()) for name in m})
