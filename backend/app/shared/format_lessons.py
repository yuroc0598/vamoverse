from __future__ import annotations

from typing import Literal, TypedDict

from app.core.numbers import to_fixed, to_text
from app.shared.wording import KIND_LABELS, PAY_COPY, PAY_METHOD_LABELS, ROSTER_PAYMENT_LABELS, TIER_LABELS

OfferingKind = Literal["private", "semi_private", "group", "hitting"]
LevelSystem = Literal["utr", "ntrp", "wtn"]
Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]
Skill = Literal["forehand", "backhand", "serve", "return", "volley", "footwork", "strategy", "mental"]
RatingSystem = Literal["utr_singles", "utr_doubles", "ntrp", "wtn"]
RatingSource = Literal["utr_profile_linked", "self_reported"]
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


def payment_label(payment_status: str, pay_method: str | None) -> str:
    if (payment_status == "paid_external" and pay_method in ("venmo", "zelle", "cash")) or (payment_status == "paid" and pay_method == "card"):
        assert pay_method is not None
        return PAY_COPY["paidWith"].replace("{method}", PAY_METHOD_LABELS[pay_method])
    return ROSTER_PAYMENT_LABELS.get(payment_status, payment_status)


def rating_value_text(system: RatingSystem, value: float) -> str:
    return to_fixed(value, 1) if system == "ntrp" else to_text(float(value))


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
