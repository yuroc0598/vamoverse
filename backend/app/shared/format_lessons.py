from __future__ import annotations

from datetime import UTC, datetime
from typing import Literal, TypedDict

from app.core.numbers import to_fixed, to_text
from app.shared.wording import KIND_LABELS, PAY_COPY, PAY_METHOD_LABELS, RATING_SOURCE_LABELS, RATING_SYSTEM_LABELS, ROSTER_PAYMENT_LABELS, TIER_LABELS

OfferingKind = Literal["private", "semi_private", "group", "hitting"]
LevelSystem = Literal["utr", "ntrp", "wtn"]
StatusTone = Literal["success", "warning", "muted", "error"]
Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]
Skill = Literal["forehand", "backhand", "serve", "return", "volley", "footwork", "strategy", "mental"]
RatingSystem = Literal["utr_singles", "utr_doubles", "ntrp", "wtn"]
RatingSource = Literal["utr_profile_linked", "self_reported"]
ChatUpdateKind = Literal[
    "booking_confirmed",
    "booking_moved",
    "booking_cancelled",
    "invite",
    "payment_remind",
    "payment_sent",
    "payment_received",
    "dispute",
    "refund",
    "waitlist",
    "lesson_moved",
    "court_changed",
    "lesson_cancelled",
    "camp_day_cancelled",
    "camp_day_plan",
    "admitted",
]
ChatUpdateActor = Literal["coach", "family", "system"]


class Certification(TypedDict):
    name: str
    level: str | None
    yearEarned: int
    expiresOn: str | None


class Rating(TypedDict):
    system: RatingSystem
    value: float
    source: RatingSource


class ChatUpdateLine(TypedDict, total=False):
    text: str
    self: str


class ChatUpdateCopy(TypedDict, total=False):
    scope: Literal["direct", "group"]
    title: str
    actors: list[ChatUpdateActor]
    required: list[str]
    optional: dict[str, str]
    coach: ChatUpdateLine | None
    others: ChatUpdateLine | None


_SHORT_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_LONG_MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")


def presented_kind(kind: OfferingKind) -> Literal["private", "group", "hitting"]:
    if kind == "semi_private":
        return "group"
    return kind


def kind_noun(kind: OfferingKind) -> str:
    return "paid hitting session" if kind == "hitting" else KIND_LABELS[kind].lower()


def _level_num(system: LevelSystem, value: float) -> str:
    return to_fixed(value, 1) if system == "ntrp" else to_text(float(value))


def level_label(system: LevelSystem | None, low: float | None, high: float | None) -> str | None:
    if not system or (low is None and high is None):
        return None
    name = system.upper()
    if low is not None and high is not None:
        return name + " " + _level_num(system, low) + "\u2013" + _level_num(system, high)
    if low is not None:
        return name + " " + _level_num(system, low) + "+"
    assert high is not None
    return name + " up to " + _level_num(system, high)


def coach_seats_label(seats_taken: int, capacity: int, waitlist: int = 0, invited: int = 0, offered: int = 0) -> str:
    if seats_taken > capacity:
        base = str(seats_taken) + " booked · limit " + str(capacity)
    elif invited and not seats_taken - invited:
        base = str(seats_taken) + " of " + str(capacity) + " · not confirmed"
    else:
        confirmed = seats_taken - invited - offered
        base = str(confirmed) + " of " + str(capacity) + " booked" + ((" · " + str(invited) + " not confirmed") if invited else "")
        base += (" · 1 spot offered to the waitlist") if offered == 1 else (" · " + str(offered) + " spots offered to the waitlist") if offered else ""
    return base + ((" · " + str(waitlist) + " waiting") if waitlist else "")


def seats_label(seats_taken: int, capacity: int, waitlist: int = 0) -> str:
    if capacity == 1:
        return "Booked" if seats_taken else "Open"
    left = max(0, capacity - seats_taken)
    if left == 0:
        return ("Full · " + str(waitlist) + " waiting") if waitlist else "Full · join the waitlist"
    return str(left) + " of " + str(capacity) + " spots left"


def policy_label(window_hours: int, late_fee_pct: int, no_show_pct: int) -> str:
    free = "Free cancellation any time before start" if window_hours == 0 else "Free cancellation up to " + str(window_hours) + " hours before"
    late = str(late_fee_pct) + "% fee for later cancellations" if late_fee_pct else "no late-cancel fee"
    no_show = str(no_show_pct) + "% for no-shows" if no_show_pct else "no no-show fee"
    return free + "; " + late + "; " + no_show + "."


def payment_label(payment_status: str, pay_method: str | None) -> str:
    if (payment_status == "paid_external" and pay_method in ("venmo", "zelle", "cash")) or (payment_status == "paid" and pay_method == "card"):
        assert pay_method is not None
        return PAY_COPY["paidWith"].replace("{method}", PAY_METHOD_LABELS[pay_method])
    return ROSTER_PAYMENT_LABELS.get(payment_status, payment_status)


def certification_label(c: Certification) -> str:
    parts = [c["name"], c["level"] or "", str(c["yearEarned"]) if c["yearEarned"] is not None else ""]
    parts = [p for p in parts if p]
    expires = c["expiresOn"]
    if expires:
        year, month = (int(v) for v in expires.split("-")[:2])
        total = year * 12 + (month - 1)
        norm_year, norm_month = divmod(total, 12)
        moment = datetime(norm_year, norm_month + 1, 1, tzinfo=UTC)
        parts.append("expires " + _SHORT_MONTHS[moment.month - 1] + " " + str(moment.year))
    return " · ".join(parts)


def rating_value_text(system: RatingSystem, value: float) -> str:
    return to_fixed(value, 1) if system == "ntrp" else to_text(float(value))


def rating_label(r: Rating) -> str:
    return RATING_SYSTEM_LABELS[r["system"]] + " " + rating_value_text(r["system"], r["value"]) + " (" + RATING_SOURCE_LABELS[r["source"]] + ")"


def level_limit_label(system: LevelSystem | None, low: float | None, high: float | None, tiers: list[Tier] | None) -> str | None:
    rating = level_label(system, low, high)
    tier_text = ", ".join(TIER_LABELS[t] for t in tiers) if tiers else None
    if rating and tier_text:
        return rating + " or " + tier_text
    return rating if rating is not None else tier_text


def window_text(hours: float) -> str:
    if hours == 24:
        return "the day before"
    if hours % 24 == 0:
        return to_text(hours / 24) + " days before"
    return to_text(hours) + " " + ("hour" if hours == 1 else "hours") + " before"


def month_label(month: str) -> str:
    year, mon = (int(v) for v in month.split("-"))
    total = year * 12 + (mon - 1)
    norm_year, norm_month = divmod(total, 12)
    return _LONG_MONTHS[norm_month] + " " + str(norm_year)
