from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import numbers
from app.domains.accounts.service.players import display_age
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import today_in
from app.shared.wording import AGE_RANGE_MAX, DEFAULT_TIME_ZONE, TIER_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.bookings.types import Eligibility
    from app.domains.schedule.types import SessionView


def _player_rating(player: Player, session: SessionView) -> float | int | None:
    if not session["levelSystem"]:
        return None
    if session["levelSystem"] == "utr":
        doubles = bool(session["discipline"] and "doubles" in session["discipline"])
        if doubles:
            return player["utrDoubles"] if player["utrDoubles"] is not None else player["utrSingles"]
        return player["utrSingles"] if player["utrSingles"] is not None else player["utrDoubles"]
    if session["levelSystem"] == "ntrp":
        return player["ntrp"]
    return player["wtn"]


def check_eligibility(session: SessionView, player: Player, same_gender_seats: int = 0) -> Eligibility:
    junior = player["guardianUserId"] is not None
    if junior and session["audience"] == "adults":
        return {"ok": False, "reason": "This session is for adults."}
    if not junior and session["audience"] == "juniors":
        return {"ok": False, "reason": "This session is for juniors."}
    age_min, age_max = session.get("ageMin"), session.get("ageMax")
    if age_min is not None or age_max is not None:
        known = display_age(player, today_in(DEFAULT_TIME_ZONE))
        age = known if known is not None or junior else AGE_RANGE_MAX
        first = first_name(player["displayName"])
        if age is None:
            return {"ok": False, "reason": f"{first} needs a birth year on their profile to book this class."}
        if age_min is not None and age < age_min:
            return {"ok": False, "reason": f"{first} is too young for this class."}
        if age_max is not None and age_max < AGE_RANGE_MAX and age > age_max:
            return {"ok": False, "reason": f"{first} is too old for this class."}
    session_format = session["discipline"]
    if session_format == "mens_doubles" or session_format == "womens_doubles" or session_format == "mixed_doubles":
        if not player["gender"] or player["gender"] == "nonbinary":
            return {
                "ok": False,
                "reason": "This format is for men’s and women’s spots; choose an open lesson."
                if player["gender"]
                else "Add your gender in your profile to join men’s, women’s, or mixed sessions.",
            }
        if session_format == "mens_doubles" and player["gender"] != "male":
            return {"ok": False, "reason": "This is a men’s session."}
        if session_format == "womens_doubles" and player["gender"] != "female":
            return {"ok": False, "reason": "This is a women’s session."}
        if session_format == "mixed_doubles" and same_gender_seats >= (session["capacity"] + 1) // 2:
            return {
                "ok": False,
                "reason": f"The {'men’s' if player['gender'] == 'male' else 'women’s'} spots in this mixed session are full.",
            }
    tiers = session["levelTiers"] or None
    if session["levelSystem"] or tiers:
        rated = player.get("utrSingles") is not None or player.get("utrDoubles") is not None or player.get("ntrp") is not None or player.get("wtn") is not None
        if junior and not rated:
            return {"ok": True, "needsApproval": False}
        rating = _player_rating(player, session)
        in_range = (
            session["levelSystem"] is not None
            and rating is not None
            and (session["levelMin"] is None or rating >= session["levelMin"])
            and (session["levelMax"] is None or rating <= session["levelMax"])
        )
        tier_fits = tiers is not None and player["tier"] is not None and player["tier"] in tiers
        if not in_range and not tier_fits:
            name = session["levelSystem"].upper() if session["levelSystem"] else None
            if name and rating is not None:
                reason = f"Your {name} {numbers.to_text(rating)} is outside this lesson’s range, so the coach will confirm your spot."
            elif tiers and player["tier"]:
                reason = f"This session is for {', '.join(TIER_LABELS[t] for t in tiers)}, so the coach will confirm your spot."
            elif name:
                reason = f"No {name} on your profile, so the coach will confirm your spot."
            else:
                reason = "This session is for players at the listed levels, so the coach will confirm your spot."
            return {"ok": True, "needsApproval": True, "reason": reason}
    return {"ok": True, "needsApproval": False}


def range_text(session: SessionView) -> str | None:
    lo = session["levelMin"]
    hi = session["levelMax"]
    if lo is None and hi is None:
        return None
    if lo is not None and hi is not None:
        return f"{numbers.to_text(lo)}–{numbers.to_text(hi)}"
    if lo is not None:
        return f"{numbers.to_text(lo)} and up"
    assert hi is not None
    return f"up to {numbers.to_text(hi)}"


def player_level_text(session: SessionView, player: Player) -> dict[str, str | None]:
    system = session["levelSystem"]
    if system:
        name = system.upper()
        rating = _player_rating(player, session)
        span = range_text(session)
        group = f"this group is {name} {span}" if span else f"this group is {name}"
        full_group = f"This group is {name} {span}" if span else f"This group is {name}"
        if rating is not None:
            level = f"{name} {numbers.to_text(rating)}"
            lo = session["levelMin"]
            hi = session["levelMax"]
            if lo is not None and rating < lo:
                return {"level": level, "note": f"needs {span}", "group": full_group}
            if hi is not None and rating > hi:
                return {"level": level, "note": f"needs {span}", "group": full_group}
            return {"level": level, "note": None, "group": full_group}
        for other_system, value in (("UTR", player["utrSingles"]), ("NTRP", player["ntrp"]), ("WTN", player["wtn"])):
            if other_system != name and value is not None:
                return {"level": f"{other_system} {numbers.to_text(value)}", "note": group, "group": full_group}
        return {"level": "Unrated", "note": group, "group": full_group}
    tiers = session["levelTiers"] or None
    if tiers and player["tier"] is not None:
        return {"level": TIER_LABELS[player["tier"]], "note": None, "group": None}
    return {"level": None, "note": None, "group": None}


def quote_level_note(session: SessionView, player: Player | None) -> str | None:
    if player is None:
        return None
    line = player_level_text(session, player)
    if line["level"] is None:
        return None
    if line["note"] is None:
        return line["level"]
    coach = first_name(session["providerName"])
    price = format_money(session["priceCents"])
    if line["level"] == "Unrated":
        return f"{line['group']}. So {coach} answers first. Nothing is charged until you’re in. If {coach} accepts, you owe {price}."
    return f"{line['group']}. You’re {line['level']}, so {coach} answers first. Nothing is charged until you’re in. If {coach} accepts, you owe {price}."
