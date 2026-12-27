from datetime import datetime

from app.core import clock, text
from app.core.db import Db
from app.core.errors import fail
from app.core.numbers import round_half_up
from app.core.text import fill
from app.domains.bookings.service.owed import list_owed
from app.domains.calendar.repo import coach_week as repo
from app.domains.calendar.service.calendar_text import (
    day_title,
    kind_of,
    not_paid_text,
    time_range_text,
    week_range_text,
    week_start_of,
    week_summary,
)
from app.domains.calendar.service.pending import attach_pending_entries
from app.domains.calendar.service.scopes import day_scopes
from app.domains.calendar.types import (
    BlockRow,
    CalendarItem,
    CalendarState,
    CoachDay,
    CoachDayItem,
    CoachDays,
    CoachDayStart,
    CoachEventDayRow,
    CoachOwnRow,
    CoachSessionRow,
    CoachWeek,
    CoachWeeks,
    Entry,
    EntryCtx,
    PayTagInfo,
    SettledMarks,
    UnpaidBy,
)
from app.domains.coaches.service.hours import blocks_between
from app.domains.coaches.service.profile import provider_time_zone
from app.domains.events.service.signups import list_owed_registrations
from app.domains.payments.service.direct import sent_claim_of, unclaimed
from app.domains.schedule.service.series_status import session_invitees
from app.domains.schedule.service.start_times import start_on, usual_start
from app.shared import time as time_
from app.shared.wording import CALENDAR_KIND_LABELS, CANCEL_REASON_LABELS, COACH_CALENDAR_COPY, HOURS_COPY

MAX_DAYS = 42


async def unpaid_by(db: Db, provider_id: str, at: datetime | None = None) -> UnpaidBy:
    sessions: dict[str, set[str]] = {}
    events: dict[str, set[str]] = {}

    def add(target: dict[str, set[str]], key: str, name: str) -> None:
        target.setdefault(key, set()).add(text.trim(name).lower())

    for o in await list_owed(db, provider_id, 100, at):
        if unclaimed(o["amountCents"], sent_claim_of(o) if o.get("playerOwes") else None) > 0:
            add(sessions, o["sessionId"], o["playerName"])
    for o in await list_owed_registrations(db, provider_id):
        if o["amountCents"] > 0:
            add(events, o["eventId"], o["playerName"])
    return {"sessions": sessions, "events": events}


def pay_tag_of(s: CoachSessionRow, unpaid: UnpaidBy, settled: dict[str, SettledMarks], reported: set[str]) -> PayTagInfo | None:
    if s["id"] in reported:
        return {"kind": "check", "text": COACH_CALENDAR_COPY["checkTag"]}
    if s["kind"] == "group" or s["capacity"] != 1:
        return None
    if s["id"] in unpaid["sessions"]:
        return None
    st = settled.get(s["id"])
    if st is None:
        return None
    if st["credit"]:
        return {"kind": "prepaid", "text": COACH_CALENDAR_COPY["prepaidTag"]}
    if st["paid"]:
        return {"kind": "paid", "text": COACH_CALENDAR_COPY["paidTag"]}
    return None


def session_who(s: CoachSessionRow) -> str:
    named = kind_of(s["kind"]) != "group_lesson" and s["capacity"] <= 4
    if not named:
        return f"{s['seats']} of {max(s['seats'], s['capacity'])}"
    if s["names"] is not None:
        return s["names"]
    if s["lateNames"]:
        return fill(COACH_CALENDAR_COPY["cancelledLateBy"], name=s["lateNames"])
    if s["cancelledNames"]:
        return fill(COACH_CALENDAR_COPY["cancelledBy"], name=s["cancelledNames"])
    return COACH_CALENDAR_COPY["noOneBooked"]


def session_status_label(s: CoachSessionRow, cancelled: bool) -> str | None:
    if cancelled:
        return COACH_CALENDAR_COPY["cancelled"]
    if not s["seats"] and s["lateNames"]:
        return COACH_CALENDAR_COPY["cancelledLate"]
    if s["offered"] > 0 and s["confirmed"] == 0:
        return COACH_CALENDAR_COPY["offeredWho"]
    return None


def session_entry(s: CoachSessionRow, entry_ctx: EntryCtx) -> Entry:
    unpaid = entry_ctx["unpaid"]
    settled = entry_ctx["settled"]
    invite_map = entry_ctx["invite_map"]
    time_zone = entry_ctx["time_zone"]
    now = entry_ctx["now"]
    kind = kind_of(s["kind"])
    cancelled = s["status"] == "cancelled"
    state: CalendarState = (
        "cancelled" if cancelled else "confirmed" if s["confirmed"] > 0 else "pending" if s["seats"] > 0 or s["invitedSeats"] > 0 else "unbooked"
    )
    named = kind != "group_lesson" and s["capacity"] <= 4
    is_open = not cancelled and s["seats"] == 0 and s["invitedSeats"] == 0 and named
    alerts = [
        *([f"{s['requested']} asking to join"] if s["requested"] > 0 and not cancelled else []),
        *([COACH_CALENDAR_COPY["offeredWho"]] if s["offered"] > 0 and not cancelled and not named else []),
        *([COACH_CALENDAR_COPY["bookCourt"]] if s["courtStatus"] == "needs_booking" and not cancelled and clock.ms(s["startsAt"]) > now else []),
    ]
    player_id = entry_ctx["solo"].get(s["id"])
    photo_url = entry_ctx["photos"].get(player_id) if player_id else None
    reason_key = s["cancelReasonKey"] if cancelled else (s["bookingCancelReasonKey"] if s["seats"] == 0 else None)
    dropped_who = fill(COACH_CALENDAR_COPY["cancelledLateBy"], name=s["lateNames"]) if s["lateNames"] else None
    if dropped_who is None and s["droppedNames"]:
        dropped_who = fill(COACH_CALENDAR_COPY["cancelledBy"], name=s["droppedNames"])
    was_cancelled = is_open and dropped_who is not None
    item: CalendarItem = {
        "id": f"session:{s['id']}",
        "kind": kind,
        "kindLabel": CALENDAR_KIND_LABELS[kind],
        "title": s["title"],
        "startsAt": s["startsAt"],
        "endsAt": s["endsAt"],
        "timeText": time_range_text(s["startsAt"], s["endsAt"], time_zone),
        "place": s["place"],
        "who": session_who(s),
        "dayText": None,
        "notPaid": None if cancelled else not_paid_text(unpaid["sessions"].get(s["id"])),
        "invitees": invite_map.get(s["id"]) or [],
        "isInvite": len(invite_map.get(s["id"]) or []) > 0,
        "payTag": None if cancelled else pay_tag_of(s, unpaid, settled, entry_ctx["reported"]),
        "photoUrl": None if cancelled else photo_url,
        "alerts": alerts,
        "open": is_open,
        "cancelled": cancelled,
        "wasCancelled": was_cancelled,
        "droppedWho": dropped_who if was_cancelled else None,
        "statusLabel": session_status_label(s, cancelled),
        "cancelReason": {"key": reason_key, "label": CANCEL_REASON_LABELS[reason_key]} if reason_key and reason_key in CANCEL_REASON_LABELS else None,
        "link": {"sessionId": s["id"], "eventId": None, "dayId": None, "bookingId": None, "registrationId": None},
    }
    if is_open and s["kind"] == "private":
        item["offeringKind"] = s["kind"]
    return {
        "date": time_.zoned_parts(s["startsAt"], time_zone)["date"],
        "side": "teach",
        "state": state,
        "counted": not cancelled and s["confirmed"] > 0,
        "pending": not cancelled and (s["seats"] > 0 or s["invitedSeats"] > 0) and s["confirmed"] == 0,
        "eventId": None,
        "eventTitle": None,
        "offeringKind": s["kind"],
        "offeringId": s["offeringId"],
        "weekly": s["weekly"],
        "slots": s["slots"],
        "item": item,
    }


def event_entry(d: CoachEventDayRow, entry_ctx: EntryCtx) -> Entry:
    unpaid = entry_ctx["unpaid"]
    time_zone = entry_ctx["time_zone"]
    kind = "tournament" if d["kind"] == "match" else "camp"
    cancelled = d["cancelled"]
    return {
        "date": time_.zoned_parts(d["startsAt"], time_zone)["date"],
        "side": "teach",
        "state": "cancelled" if cancelled else "confirmed" if d["signedUp"] > 0 else "unbooked",
        "counted": not cancelled and d["signedUp"] > 0,
        "pending": False,
        "eventId": d["eventId"],
        "eventTitle": d["title"],
        "offeringKind": None,
        "offeringId": None,
        "weekly": False,
        "slots": False,
        "item": {
            "id": f"eventday:{d['id']}",
            "kind": kind,
            "kindLabel": CALENDAR_KIND_LABELS[kind],
            "offeringKind": None,
            "title": d["title"],
            "startsAt": d["startsAt"],
            "endsAt": d["endsAt"],
            "timeText": time_range_text(d["startsAt"], d["endsAt"], time_zone),
            "place": d["place"],
            "who": f"{d['signedUp']} of {max(d['signedUp'], d['capacity'])}" if d["capacity"] else f"{d['signedUp']} signed up",
            "dayText": f"Day {d['dayNumber']} of {d['dayCount']}" if not cancelled and d["dayCount"] > 1 else None,
            "notPaid": None if cancelled else not_paid_text(unpaid["events"].get(d["eventId"])),
            "payTag": None,
            "photoUrl": None,
            "alerts": [],
            "open": False,
            "cancelled": cancelled,
            "statusLabel": COACH_CALENDAR_COPY["cancelled"] if cancelled else None,
            "cancelReason": None,
            "link": {"sessionId": None, "eventId": d["eventId"], "dayId": d["id"], "bookingId": None, "registrationId": None},
        },
    }


def own_entry(b: CoachOwnRow, time_zone: str) -> Entry:
    booking_id = b["id"]
    registration_id = booking_id.split(":")[0] if b["kind"] == "signup" else None
    settled = b["payStatus"] in ("paid", "paid_external", "credit", "refunded", "waived")
    return {
        "date": time_.zoned_parts(b["startsAt"], time_zone)["date"],
        "side": "play" if b["self"] else "family" if b["guardian"] else "other",
        "state": "cancelled" if b["cancelled"] else "confirmed",
        "counted": False,
        "pending": False,
        "eventId": None,
        "eventTitle": None,
        "offeringKind": None,
        "offeringId": None,
        "weekly": False,
        "slots": False,
        "item": {
            "id": f"{b['kind']}:{b['id']}",
            "kind": "booking",
            "kindLabel": CALENDAR_KIND_LABELS["booking"],
            "offeringKind": None,
            "title": f"{b['title']} · {b['coach']}",
            "startsAt": b["startsAt"],
            "endsAt": b["endsAt"],
            "timeText": time_range_text(b["startsAt"], b["endsAt"], time_zone),
            "place": b["place"],
            "who": b["player"],
            "dayText": None,
            "notPaid": None if b["cancelled"] or settled else not_paid_text({b["player"] or ""}),
            "payTag": None,
            "photoUrl": None,
            "alerts": [],
            "open": False,
            "cancelled": b["cancelled"],
            "statusLabel": COACH_CALENDAR_COPY["cancelled"] if b["cancelled"] else None,
            "cancelReason": None,
            "link": {
                "sessionId": None,
                "eventId": None,
                "dayId": None,
                "bookingId": b["id"] if b["kind"] == "booking" else None,
                "registrationId": registration_id,
            },
        },
    }


async def reported_by(db: Db, provider_id: str, start: datetime, end: datetime) -> set[str]:
    return {r["sessionId"] for r in await db.query(repo.REPORTED, [provider_id, start, end])}


async def load_entries(db: Db, provider_id: str, user_id: str, from_: str, to_inclusive: str, time_zone: str) -> list[Entry]:
    start = time_.zoned_to_utc(from_, "00:00", time_zone)
    end = time_.zoned_to_utc(time_.add_days(to_inclusive, 1), "00:00", time_zone)
    unpaid = await unpaid_by(db, provider_id, clock.fixture_business_now())
    now = clock.ms(clock.business_now())
    settled: dict[str, SettledMarks] = {
        r["sessionId"]: SettledMarks(credit=r["credit"], paid=r["paid"]) for r in await db.query(repo.SETTLED, [provider_id, start, end])
    }
    sessions = await db.query(repo.SESSIONS, [provider_id, start, end, COACH_CALENDAR_COPY["invitedWho"], COACH_CALENDAR_COPY["offeredWho"]])
    invite_map = await session_invitees(db, [x["id"] for x in sessions])
    solo: dict[str, str] = {}
    if sessions:
        for r in await db.query(repo.SOLO, [[x["id"] for x in sessions]]):
            solo[r["sessionId"]] = r["playerId"]
    photos: dict[str, str | None] = {}
    if solo:
        for r in await db.query(repo.solo_photos_sql(), [provider_id, list(solo.values())]):
            photos[r["id"]] = r["photoUrl"]
    entry_ctx: EntryCtx = {
        "unpaid": unpaid,
        "settled": settled,
        "reported": await reported_by(db, provider_id, start, end),
        "invite_map": invite_map,
        "solo": solo,
        "photos": photos,
        "time_zone": time_zone,
        "now": now,
    }
    entries: list[Entry] = []
    for s in sessions:
        entries.append(session_entry(s, entry_ctx))
    for d in await db.query(repo.EVENT_DAYS, [user_id, start, end]):
        entries.append(event_entry(d, entry_ctx))
    for b in await db.query(repo.OWN, [user_id, start, end]):
        entries.append(own_entry(b, time_zone))
    await attach_pending_entries(db, user_id, entries, time_zone)
    entries.sort(key=lambda e: clock.ms(e["item"]["startsAt"]))
    return entries


def check_range(from_: str, to: str) -> int:
    span = (
        round_half_up((datetime.fromisoformat(f"{to}T00:00:00+00:00").timestamp() - datetime.fromisoformat(f"{from_}T00:00:00+00:00").timestamp()) / 86_400) + 1
    )
    if span < 1 or span > MAX_DAYS:
        raise fail.bad_request(f"Choose 1 to {MAX_DAYS} days.", {"reason": "range_invalid"})
    return span


async def calendar_days(db: Db, provider_id: str, user_id: str, from_: str, to: str) -> CoachDays:
    span = check_range(from_, to)
    time_zone = await provider_time_zone(db, provider_id)
    now = clock.business_now()
    today = time_.today_in(time_zone, now)
    tomorrow = time_.add_days(today, 1)
    entries = await load_entries(db, provider_id, user_id, from_, to, time_zone)
    blocks = await blocks_between(
        db, provider_id, time_.zoned_to_utc(from_, "00:00", time_zone), time_.zoned_to_utc(time_.add_days(to, 1), "00:00", time_zone), time_zone
    )
    block_rows: list[BlockRow] = [
        {
            "date": time_.zoned_parts(b["startsAt"], time_zone)["date"],
            "block": {
                "id": b["id"],
                "title": HOURS_COPY["busy"],
                "hasNote": b["note"] is not None,
                "startsAt": b["startsAt"],
                "endsAt": b["endsAt"],
                "timeText": time_range_text(b["startsAt"], b["endsAt"], time_zone),
                "weekly": b["weekly"],
                "repeatText": HOURS_COPY["weekly"] if b["weekly"] else None,
            },
        }
        for b in blocks
    ]
    usual = await usual_start(db, provider_id)
    days: list[CoachDay] = []
    for i in range(span):
        date = time_.add_days(from_, i)
        day_items = [e for e in entries if e["date"] == date]
        add_start = start_on(
            date, time_zone, now, [{"startsAt": e["item"]["startsAt"], "endsAt": e["item"]["endsAt"]} for e in day_items if not e["item"]["cancelled"]], usual
        )
        day_items_out: list[CoachDayItem] = [{**e["item"], "side": e["side"], "state": e["state"]} for e in day_items]
        add_start_out: CoachDayStart | None = {"date": add_start["date"], "time": add_start["time"]} if add_start else None
        day: CoachDay = {
            "date": date,
            "isToday": date == today,
            "canAdd": add_start_out is not None,
            "addStart": add_start_out,
            "title": day_title(date, today, time_zone),
            "emptyText": COACH_CALENDAR_COPY["nothingToday"]
            if date == today
            else COACH_CALENDAR_COPY["nothingTomorrow"]
            if date == tomorrow
            else COACH_CALENDAR_COPY["free"],
            "items": day_items_out,
            "blocks": [b["block"] for b in block_rows if b["date"] == date],
        }
        days.append(day)
    return {"timezone": time_zone, "today": today, "title": week_range_text(from_, to), "days": days, "scopes": await day_scopes(db, user_id, provider_id)}


async def calendar_weeks(db: Db, provider_id: str, user_id: str, from_: str, count: int, week_start: int) -> CoachWeeks:
    time_zone = await provider_time_zone(db, provider_id)
    first = week_start_of(from_, week_start)
    last = time_.add_days(first, count * 7 - 1)
    now = clock.business_now()
    this_week = week_start_of(time_.today_in(time_zone, now), week_start)
    entries = await load_entries(db, provider_id, user_id, first, last, time_zone)
    weeks: list[CoachWeek] = []
    for i in range(count):
        start = time_.add_days(first, i * 7)
        end = time_.add_days(start, 6)
        range_text = week_range_text(start, end)
        offset = round_half_up(
            (datetime.fromisoformat(f"{start}T00:00:00+00:00").timestamp() - datetime.fromisoformat(f"{this_week}T00:00:00+00:00").timestamp()) / (7 * 86_400)
        )
        if offset == 0:
            title = fill(COACH_CALENDAR_COPY["thisWeek"], range=range_text)
        elif offset == 1:
            title = fill(COACH_CALENDAR_COPY["nextWeek"], range=range_text)
        elif offset == -1:
            title = fill(COACH_CALENDAR_COPY["lastWeek"], range=range_text)
        else:
            title = range_text
        weeks.append({"start": start, "end": end, "title": title, **week_summary([e for e in entries if start <= e["date"] <= end], clock.ms(now))})
    return {"weeks": weeks}
