from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core import text as core_text
from app.domains.accounts.service.visibility import class_place
from app.shared.events_format import event_date_range
from app.shared.format_lessons import level_limit_label
from app.shared.format_money import format_money
from app.shared.names import first_name
from app.shared.time_base import parse, zone_info
from app.shared.time_display import LONG_WEEKDAYS, SHORT_WEEKDAYS, format_date_time, format_occurrence, format_session_range, format_time
from app.shared.wording import BOOKING_COPY, FIND_CARD_COPY, MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.events.types import EventCard
    from app.domains.find.types import (
        CampCard,
        CardBase,
        CardTarget,
        CoachRow,
        EnrolledPlayer,
        FindCard,
        FoundPerson,
        GroupedDate,
        InvitedPlayer,
        RawCard,
        SlotRow,
        UsableSession,
        YourCoach,
    )
    from app.domains.schedule.types import SessionView


KIND_OF = {"private": "private", "semi_private": "semi_private", "group": "group", "hitting": "hitting"}


def session_raws(usable: list[UsableSession], seen: Mapping[str, Mapping[str, bool]] | None = None) -> list[RawCard]:
    raws: list[RawCard] = []
    for u in usable:
        s = u["s"]
        spots_left = max(0, s["capacity"] - s["seatsTaken"])
        kind = KIND_OF[s["kind"]]
        raws.append(
            {
                "card": session_card(s, u["needsOk"], lines=(seen or {}).get(s["providerUserId"])),
                "at": clock.ms(s["startsAt"]),
                "kind": kind,
                "lessonKind": kind,
                "capacity": s["capacity"],
                "spotsLeft": spots_left,
                "availability": "open" if spots_left > 0 else "waitlist",
                "dayCount": None,
                "amountCents": s["priceCents"],
                "amountIsFrom": False,
                "target": {"kind": "session", "id": s["id"]},
                "endsAt": s["endsAt"],
                "timezone": s["timezone"],
                "rangeText": format_session_range(s["startsAt"], s["endsAt"], s["timezone"]),
                "providerId": s["providerId"],
                "offeringId": s["offeringId"],
                "hostSlug": s["providerSlug"],
            }
        )
    return raws


GROUPED_FIND_KINDS = ("group", "semi_private")


def _entry(r: RawCard) -> GroupedDate:
    starts_at = r["card"]["startsAt"]
    session_id = r["card"]["sessionId"]
    assert starts_at is not None and session_id is not None
    return {
        "sessionId": session_id,
        "startsAt": starts_at,
        "card": r["card"],
        "capacity": r["capacity"],
        "spotsLeft": r["spotsLeft"],
        "availability": r["availability"],
        "amountCents": r["amountCents"],
        "endsAt": r["endsAt"],
        "timezone": r["timezone"],
        "rangeText": r["rangeText"],
        "target": r["target"],
    }


def group_class_raws(raws: list[RawCard]) -> list[RawCard]:
    out: list[RawCard] = []
    by_offering: dict[str, RawCard] = {}
    for r in raws:
        if r["kind"] in GROUPED_FIND_KINDS and r["offeringId"]:
            first = by_offering.get(r["offeringId"])
            if first is None:
                grouped = r.copy()
                grouped["scheduleEntries"] = [_entry(r)]
                by_offering[r["offeringId"]] = grouped
                out.append(grouped)
            else:
                entries = first.get("scheduleEntries")
                assert entries is not None
                entries.append(_entry(r))
            continue
        out.append(r)
    return out


def anchor_grouped(
    r: RawCard,
    booked: set[str],
    enrolled: dict[str, list[EnrolledPlayer]],
    invited: dict[str, list[InvitedPlayer]] | None = None,
) -> tuple[RawCard, bool, list[EnrolledPlayer], list[InvitedPlayer]]:
    entries = r.get("scheduleEntries") or []
    ids = [e["sessionId"] for e in entries]
    anchor = next((e for e in entries if e["sessionId"] in booked), entries[0])
    swapped = r.copy()
    swapped["card"] = anchor["card"]
    swapped["capacity"] = anchor["capacity"]
    swapped["spotsLeft"] = anchor["spotsLeft"]
    swapped["availability"] = anchor["availability"]
    swapped["amountCents"] = anchor["amountCents"]
    swapped["endsAt"] = anchor["endsAt"]
    swapped["timezone"] = anchor["timezone"]
    swapped["rangeText"] = anchor["rangeText"]
    swapped["target"] = anchor["target"]
    seen: set[str] = set()
    union: list[EnrolledPlayer] = []
    for i in ids:
        for e in enrolled.get(i, []):
            if e["playerId"] not in seen:
                seen.add(e["playerId"])
                union.append(e)
    invites: list[InvitedPlayer] = []
    if invited:
        seen_invites: set[str | None] = set()
        for i in ids:
            for e in invited.get(i, []):
                if e["bookingId"] not in seen_invites:
                    seen_invites.add(e["bookingId"])
                    invites.append(e)
    return swapped, any(i in booked for i in ids), union, invites


def hold_text(until: datetime, timezone: str) -> str:
    day = format_date_time(until, timezone, {"hour": None, "minute": None})
    at = format_time(until, timezone).replace(":00 ", " ")
    return core_text.fill(BOOKING_COPY["confirmBy"], when=f"{day} at {at}") + "."


def invited_entry(player_id: str, name: str, booking_id: str, offer_expires_at: datetime | None, starts_at: datetime, timezone: str) -> InvitedPlayer:
    hold = offer_expires_at
    if hold is None:
        from app.domains.bookings.service.records import invite_expiry

        hold = invite_expiry({"startsAt": starts_at})  # type: ignore[typeddict-item]
    return {
        "playerId": player_id,
        "name": name,
        "bookingId": booking_id,
        "registrationId": None,
        "inviteLink": f"/b/{booking_id}",
        "holdUntil": hold,
        "holdText": hold_text(hold, timezone),
    }


def count(forms: str, n: int) -> str:
    one, many = forms.split("|")
    return core_text.fill(one if n == 1 else many, n=n)


def price_text(cents: int) -> str:
    return format_money(cents) if (cents or 0) > 0 else FIND_CARD_COPY["free"]


def role_label(p: Mapping[str, Any]) -> str:
    if p.get("offersCoaching") and p.get("offersHitting"):
        return FIND_CARD_COPY["both"]
    if p.get("offersHitting"):
        return FIND_CARD_COPY["hitter"]
    return FIND_CARD_COPY["coach"]


def next_open_when(starts_at: datetime, timezone: str) -> str:
    return f"{format_date_time(starts_at, timezone, {'month': None, 'day': None, 'hour': None, 'minute': None})} {format_time(starts_at, timezone)}"


def type_text(kind: str, capacity: int | None, weekly: bool, day_count: int | None) -> str:
    t = FIND_CARD_COPY["types"]
    if kind == "tournament":
        return t["tournament"]
    if kind == "camp":
        return core_text.fill(t["camp"], days=count(t["days"], day_count)) if day_count else t["campPlain"]
    if kind == "hitting":
        return t["hitting"]
    if kind == "private":
        return t["private"]
    size = t["two"] if capacity == 2 else core_text.fill(t["upTo"], n=capacity if capacity is not None else 6)
    return core_text.fill(t["group"], weekly=t["weekly"] if weekly else "", size=size)


def session_card(s: SessionView, needs_ok: bool, booked: bool = False, lines: Mapping[str, bool] | None = None) -> CardBase:
    spots_left = max(0, s["capacity"] - s["seatsTaken"])
    return {
        "kind": "session",
        "sessionId": s["id"],
        "eventId": None,
        "slotToken": None,
        "title": s["title"],
        "providerName": s["providerName"],
        "placeText": class_place(lines, s["locationName"]),
        "whenText": format_date_time(s["startsAt"], s["timezone"]),
        "booked": booked,
        "levelText": level_limit_label(s["levelSystem"], s["levelMin"], s["levelMax"], s["levelTiers"]),
        "kidsOnly": s["audience"] == "juniors",
        "spotsText": count(FIND_CARD_COPY["spotsLeft"], spots_left) if spots_left > 0 else FIND_CARD_COPY["fullWaitlist"],
        "priceText": price_text(s["priceCents"]),
        "needsOk": core_text.fill(FIND_CARD_COPY["needsOk"], coach=first_name(s["providerName"])) if needs_ok else None,
        "link": f"/s/{s['id']}",
        "startsAt": s["startsAt"],
        "scheduleText": None,
        "waitlistPosition": None,
    }


def event_card(e: EventCard, needs_ok: bool, booked: bool = False) -> CardBase:
    host = e["hosts"][0]["name"] if e["hosts"] else ""
    level = e["levels"][0] if e["levels"] else None
    start = e.get("startDate")
    end = e.get("endDate")
    return {
        "kind": "camp" if e["kind"] == "camp" else "tournament",
        "sessionId": None,
        "eventId": e["id"],
        "slotToken": None,
        "title": e["title"],
        "providerName": host,
        "placeText": None,
        "booked": booked,
        "whenText": e.get("daysLabel") or (event_date_range(start, end) if start and end else ""),
        "levelText": level_limit_label(level["system"], level["min"], level["max"], level["tiers"]) if level else None,
        "kidsOnly": e["audience"] == "juniors",
        "spotsText": None
        if e["spotsLeft"] is None
        else (count(FIND_CARD_COPY["spotsLeft"], e["spotsLeft"]) if e["spotsLeft"] > 0 else FIND_CARD_COPY["fullWaitlist"]),
        "priceText": core_text.fill(FIND_CARD_COPY["from"], price=format_money(e["priceFromCents"]))
        if (e["priceFromCents"] or 0) > 0
        else FIND_CARD_COPY["free"],
        "needsOk": core_text.fill(FIND_CARD_COPY["needsOk"], coach=first_name(host)) if needs_ok else None,
        "link": f"/e/{e['id']}",
        "startsAt": e["firstStartsAt"],
        "scheduleText": None,
        "waitlistPosition": None,
    }


def as_find_card(card: FindCard) -> FindCard:
    target: CardTarget = card["target"]
    return {
        "kind": card["kind"],
        "sessionId": card["sessionId"],
        "eventId": card["eventId"],
        "slotToken": card["slotToken"],
        "title": card["title"],
        "providerName": card["providerName"],
        "placeText": card["placeText"],
        "whenText": card["whenText"],
        "booked": card["booked"],
        "enrolled": card["enrolled"],
        "offeredPlayers": card["offeredPlayers"],
        "invited": card["invited"],
        "invitedPlayers": card["invitedPlayers"],
        "levelText": card["levelText"],
        "kidsOnly": card["kidsOnly"],
        "spotsText": card["spotsText"],
        "priceText": card["priceText"],
        "needsOk": card["needsOk"],
        "link": card["link"],
        "lessonKind": card["lessonKind"],
        "typeText": card["typeText"],
        "providerSlug": card["providerSlug"],
        "providerPhotoUrl": card["providerPhotoUrl"],
        "startsAt": card["startsAt"],
        "endsAt": card["endsAt"],
        "timezone": card["timezone"],
        "rangeText": card["rangeText"],
        "occurrenceText": card["occurrenceText"],
        "scheduleText": card["scheduleText"],
        "waitlistPosition": card["waitlistPosition"],
        "capacity": card["capacity"],
        "spotsLeft": card["spotsLeft"],
        "availability": card["availability"],
        "weekly": card["weekly"],
        "recurrence": card["recurrence"],
        "dayCount": card["dayCount"],
        "amountCents": card["amountCents"],
        "amountIsFrom": card["amountIsFrom"],
        "target": target,
    }


def _join_and(parts: list[str]) -> str:
    if len(parts) < 3:
        return MESSAGE_COPY["listAnd"].join(parts)
    return ", ".join(parts[:-1]) + MESSAGE_COPY["listAnd"] + parts[-1]


def schedule_line(dates: list[datetime], starts_at: datetime | str | None, ends_at: datetime | str | None, timezone: str, weekly: bool) -> str | None:
    if not dates:
        return None
    span = (format_occurrence(starts_at, ends_at, timezone) if starts_at and ends_at else None) or ""
    span = span.split(" · ")[-1]
    if weekly:
        days = sorted({(parse(d).astimezone(zone_info(timezone)).weekday() + 1) % 7 for d in dates})
        head = LONG_WEEKDAYS[days[0]] + "s" if len(days) == 1 else _join_and([SHORT_WEEKDAYS[d] for d in days])
        return f"{head} {span}" if span else head
    labels = [format_date_time(d, timezone, {"hour": None, "minute": None}) for d in sorted(dates, key=lambda d: parse(d).timestamp())]
    head = _join_and(labels)
    return f"{head} · {span}" if span else head


SLOT_COPY = {"available": "Available"}


def slot_card(row: SlotRow) -> CardBase:
    s = row["slot"]
    day = parse(s["startsAt"]).astimezone(zone_info(row["timezone"])).date().isoformat()
    return {
        "kind": "openTime",
        "sessionId": None,
        "eventId": None,
        "slotToken": s["slotToken"],
        "title": row["providerName"],
        "providerName": row["providerName"],
        "placeText": row["placeText"],
        "whenText": format_date_time(s["startsAt"], row["timezone"]),
        "booked": False,
        "levelText": None,
        "kidsOnly": False,
        "spotsText": SLOT_COPY["available"],
        "priceText": price_text(row["priceCents"]),
        "needsOk": None,
        "link": f"/p/{row['providerSlug']}/book?date={day}&startsAt={s['startsAt']}",
        "startsAt": parse(s["startsAt"]),
        "scheduleText": None,
        "waitlistPosition": None,
    }


def as_camp_card(card: CardBase) -> CampCard:
    return {
        "kind": "camp" if card["kind"] == "camp" else "tournament",
        "sessionId": None,
        "eventId": card["eventId"],
        "title": card["title"],
        "providerName": card["providerName"],
        "whenText": card["whenText"],
        "booked": card["booked"],
        "enrolled": [],
        "offeredPlayers": [],
        "invited": False,
        "invitedPlayers": [],
        "levelText": card["levelText"],
        "kidsOnly": card["kidsOnly"],
        "spotsText": card["spotsText"],
        "priceText": card["priceText"],
        "needsOk": card["needsOk"],
        "link": card["link"],
        "startsAt": None,
    }


def as_coach(row: CoachRow) -> YourCoach:
    return {"providerId": row["providerId"], "slug": row["slug"], "name": row["name"], "photoUrl": row["photoUrl"]}


def as_person(card: FoundPerson) -> FoundPerson:
    return {
        "providerId": card["providerId"],
        "slug": card["slug"],
        "target": card["target"],
        "name": card["name"],
        "photoUrl": card["photoUrl"],
        "roleLabel": card["roleLabel"],
        "rating": card["rating"],
        "area": card["area"],
        "fromText": card["fromText"],
        "nextOpenAt": card["nextOpenAt"],
        "nextOpenText": card["nextOpenText"],
    }
