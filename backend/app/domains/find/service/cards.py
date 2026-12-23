from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import text as core_text
from app.shared.events_format import event_date_range
from app.shared.format_lessons import level_limit_label
from app.shared.format_money import format_money
from app.shared.names import first_name
from app.shared.time_display import format_date_time, format_time
from app.shared.wording import FIND_CARD_COPY

if TYPE_CHECKING:
    from app.domains.events.types import EventCard
    from app.domains.find.types import CampCard, CardBase, CardTarget, CoachRow, FindCard, FoundPerson, YourCoach
    from app.domains.schedule.types import SessionView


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


def session_card(s: SessionView, needs_ok: bool, booked: bool = False) -> CardBase:
    spots_left = max(0, s["capacity"] - s["seatsTaken"])
    return {
        "kind": "session",
        "sessionId": s["id"],
        "eventId": None,
        "title": s["title"],
        "providerName": s["providerName"],
        "whenText": format_date_time(s["startsAt"], s["timezone"]),
        "booked": booked,
        "levelText": level_limit_label(s["levelSystem"], s["levelMin"], s["levelMax"], s["levelTiers"]),
        "kidsOnly": s["audience"] == "juniors",
        "spotsText": count(FIND_CARD_COPY["spotsLeft"], spots_left) if spots_left > 0 else FIND_CARD_COPY["fullWaitlist"],
        "priceText": price_text(s["priceCents"]),
        "needsOk": core_text.fill(FIND_CARD_COPY["needsOk"], coach=first_name(s["providerName"])) if needs_ok else None,
        "link": f"/s/{s['id']}",
        "startsAt": s["startsAt"],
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
        "title": e["title"],
        "providerName": host,
        "booked": booked,
        "whenText": event_date_range(start, end) if start and end else "",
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
    }


def as_find_card(card: FindCard) -> FindCard:
    target: CardTarget = card["target"]
    return {
        "kind": card["kind"],
        "sessionId": card["sessionId"],
        "eventId": card["eventId"],
        "title": card["title"],
        "providerName": card["providerName"],
        "whenText": card["whenText"],
        "booked": card["booked"],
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


def as_camp_card(card: CardBase) -> CampCard:
    return {
        "kind": "camp" if card["kind"] == "camp" else "tournament",
        "sessionId": None,
        "eventId": card["eventId"],
        "title": card["title"],
        "providerName": card["providerName"],
        "whenText": card["whenText"],
        "booked": card["booked"],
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
