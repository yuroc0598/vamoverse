from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock, numbers, text
from app.shared import time as time_lib
from app.shared.wording import DRAW_LINK_LABELS

if TYPE_CHECKING:
    from app.domains.events.types import DivisionView, EventDayView, EventLevelLimit, EventOptionView, EventRow, LevelSource, OptionTerms, RawOptionRow

SAFE_MAX = 2**53 - 1

LEVEL_FIELD = {"utr": None, "ntrp": "ntrp", "wtn": "wtn"}

GENDER_FITS = {"boys": ["male"], "men": ["male"], "girls": ["female"], "women": ["female"], "mixed": None, "open": None}


def mask_contact(email: str | None, phone: str | None) -> str:
    if email:
        parts = email.split("@")
        return f"{text.cut(parts[0], 0, 1)}•••@{parts[1] if len(parts) > 1 else ''}"
    return f"{text.cut(phone, 0, 2)} •••• {phone[-4:]}" if phone else "Invited"


def level_of(e: LevelSource) -> EventLevelLimit | None:
    tiers = e.get("levelTiers")
    if not e.get("levelSystem") and not (tiers or []):
        return None
    level: EventLevelLimit = {
        "system": e.get("levelSystem"),
        "min": e.get("levelMin"),
        "max": e.get("levelMax"),
        "tiers": tiers if (tiers or []) else None,
        "requireLinkedRating": bool(e.get("requireLinkedRating")),
    }
    return level


def current_price(o: RawOptionRow, timezone: str, now: datetime | None = None) -> int:
    at = now if now is not None else clock.now()
    if o["earlyPriceCents"] is not None and o["earlyUntil"] is not None and time_lib.today_in(timezone, at) <= o["earlyUntil"]:
        return o["earlyPriceCents"]
    return o["priceCents"]


def option_terms(
    o: RawOptionRow,
    days: Sequence[EventDayView],
    event: EventRow,
    freed_day_ids: set[str] | None = None,
    now: datetime | None = None,
) -> OptionTerms:
    event_cap = event["capacity"] if event["capacity"] is not None else SAFE_MAX
    covered = [d for d in days if d["id"] in o["dayIds"] and d["status"] == "scheduled"]
    day_room = min(event_cap - d["seatsTaken"] + (1 if freed_day_ids and d["id"] in freed_day_ids else 0) for d in covered) if covered else 0
    option_room = o["capacity"] - o["taken"] if o["capacity"] is not None else SAFE_MAX
    seats_left = max(0, min(day_room, option_room))
    per_day = event["pricePerDayCents"] if event["pricingMode"] == "per_day" else None
    if per_day is not None:
        base = per_day * len(o["dayIds"])
        current = per_day * len(covered)
        cancelled = sum(1 for d in days if d["id"] in o["dayIds"] and d["status"] == "cancelled")
        return {
            "seatsLeft": seats_left,
            "full": seats_left <= 0,
            "currentPriceCents": current,
            "base": base,
            "cancelledDays": cancelled,
            "dayCount": len(covered),
            "perDayCents": per_day,
        }
    base = current_price(o, event["timezone"], now)
    cancelled = sum(1 for d in days if d["id"] in o["dayIds"] and d["status"] == "cancelled")

    def after_cancelled(cents: int) -> int:
        return max(0, cents - numbers.round_half_up(cents / max(1, len(o["dayIds"]))) * cancelled)

    current = after_cancelled(base)
    day_count = len(covered)
    return {
        "seatsLeft": seats_left,
        "full": seats_left <= 0,
        "currentPriceCents": current,
        "base": base,
        "cancelledDays": cancelled,
        "dayCount": day_count,
        "perDayCents": current // day_count if day_count else current,
    }


def price_from(options: Sequence[EventOptionView | OptionTerms]) -> int:
    unfilled = [o for o in options if not o["full"]]
    pool = unfilled or options
    return min(o["currentPriceCents"] for o in pool) if pool else 0


def draw_link_label(status: str, can_run_draw: bool) -> str | None:
    if can_run_draw:
        return DRAW_LINK_LABELS.get(status)
    return DRAW_LINK_LABELS["published"] if status == "published" else None


def to_division(o: RawOptionRow) -> DivisionView | None:
    fmt = o["format"]
    gender = o["gender"]
    if not fmt or not gender:
        return None
    status = o["drawStatus"] if o["drawStatus"] is not None else "none"
    return {
        "format": fmt,
        "gender": gender,
        "ageMin": o["divAgeMin"],
        "ageMax": o["divAgeMax"],
        "level": level_of(
            {
                "levelSystem": o["divLevelSystem"],
                "levelMin": o["divLevelMin"],
                "levelMax": o["divLevelMax"],
                "levelTiers": o["divLevelTiers"],
                "requireLinkedRating": o["divRequireLinked"],
            }
        ),
        "entries": o["entries"],
        "unpaired": o["unpaired"],
        "drawStatus": status,
        "drawLinkLabel": draw_link_label(status, False),
    }
