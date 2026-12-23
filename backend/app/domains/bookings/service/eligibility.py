from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import numbers
from app.shared.wording import TIER_LABELS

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
