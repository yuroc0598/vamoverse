from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import numbers, text
from app.domains.accounts.service import players as players_svc
from app.domains.events.service import view_calc as calc
from app.shared.names import first_name
from app.shared.wording import ATTEND_COPY, TIER_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.events.types import Eligibility, EligibilityOptions, Limits


IneligibleReason = Literal[
    "sign_in_required",
    "phone_not_verified",
    "not_published",
    "deadline_passed",
    "started",
    "cancelled",
    "full",
    "already_registered",
    "audience_adults",
    "audience_juniors",
    "too_young",
    "too_old",
    "level_below",
    "level_above",
    "rating_or_tier_missing",
    "rating_required",
    "tier_required",
    "tier_not_allowed",
    "rating_not_linked",
    "gender",
    "draw_made",
    "consent_missing",
    "host",
]

INELIGIBLE_MESSAGES = {
    "sign_in_required": "Sign in to sign up. It takes a minute with your mobile number.",
    "phone_not_verified": "Verify your mobile number to sign up.",
    "not_published": "Sign-ups aren’t open yet.",
    "deadline_passed": "Sign-ups have closed.",
    "started": "This has already started.",
    "cancelled": "This was cancelled.",
    "full": "This is full and the waitlist is closed.",
    "already_registered": "Already signed up.",
    "audience_adults": "This is for adults.",
    "audience_juniors": "This is for juniors.",
    "too_young": "Below the minimum age.",
    "too_old": "Above the maximum age.",
    "level_below": "Below the level range.",
    "level_above": "Above the level range.",
    "rating_or_tier_missing": "Add a rating or level to this player’s profile first.",
    "rating_required": "This needs a rating in the listed range.",
    "tier_required": "This is for players at the listed levels.",
    "tier_not_allowed": "This level isn’t one of the listed levels.",
    "rating_not_linked": "This needs a UTR rating with a linked UTR profile.",
    "gender": "This division is for another gender.",
    "draw_made": "The draw is made, so entries are closed.",
    "consent_missing": "Guardian consent is missing for this junior.",
    "host": "You’re hosting this.",
}


def _level_sentence(player: Player, need: str) -> str:
    tier = TIER_LABELS[player["tier"]] if player["tier"] else None
    article = "an" if (tier or " ")[0].lower() in "aeiou" else "a"
    if player["guardianUserId"] is not None:
        return f"{first_name(player['displayName'])} is {article} {tier}; this one is for {need}."
    return f"You’re {article} {tier}; this one is for {need}."


def _rating_sentence(player: Player, system: str, rating: float, need: str) -> str:
    label = {"utr": "UTR", "ntrp": "NTRP", "wtn": "WTN"}[system]
    if player["guardianUserId"] is not None:
        return f"{first_name(player['displayName'])} has {label} {numbers.to_text(rating)}; this one is for {label} {need}."
    return f"You have {label} {numbers.to_text(rating)}; this one is for {label} {need}."


def _rating_need(e: Limits) -> str:
    lo = numbers.to_text(e["levelMin"]) if e["levelMin"] is not None else None
    hi = numbers.to_text(e["levelMax"]) if e["levelMax"] is not None else None
    if lo is not None and hi is not None:
        return f"{lo}–{hi}"
    return lo or hi or ""


def _tier_need(candidates: list[str]) -> str:
    labels = [TIER_LABELS[t] for t in candidates]
    if len(labels) > 1:
        return ", ".join(labels[:-1]) + f" and {labels[-1]}"
    return labels[0]


def eligibility_for(e: Limits, player: Player, *, options: EligibilityOptions) -> Eligibility:
    opts = options

    def no(reason: IneligibleReason) -> Eligibility:
        return {"eligible": False, "waitlist": False, "reason": reason, "message": INELIGIBLE_MESSAGES[reason]}

    if opts["already_registered"]:
        return no("already_registered")
    junior = player["guardianUserId"] is not None
    junior_no_level = junior and not players_svc.has_level(player)
    if junior and e["audience"] == "adults":
        return no("audience_adults")
    if not junior and e["audience"] == "juniors":
        return no("audience_juniors")
    genders = calc.GENDER_FITS[e["gender"]] if e.get("gender") else None
    if genders is not None and player["gender"] not in genders:
        return no("gender")
    if not junior_no_level and not players_svc.has_level(player) and (e["levelSystem"] or (e["levelTiers"] or [])):
        return no("rating_or_tier_missing")
    if (e["ageMin"] is not None or e["ageMax"] is not None) and opts["age_on_date"]:
        age = players_svc.display_age(player, opts["age_on_date"])
        if age is None and player["guardianUserId"] is None:
            age = 18
        if age is None:
            noun = "tournament" if opts.get("what") == "division" else "camp"
            return {
                **no("too_young" if e["ageMin"] is not None else "too_old"),
                "message": f"{first_name(player['displayName'])} needs a birth year on their profile to sign up for this {noun}.",
            }
        age_min = e["ageMin"]
        age_max = e["ageMax"]
        if age_min is not None and age_max is not None:
            age_range = f"{numbers.to_text(age_min)}–{numbers.to_text(age_max)}"
        elif age_min is not None:
            age_range = text.fill(ATTEND_COPY["andUp"], min=numbers.to_text(age_min))
        elif age_max is not None:
            age_range = text.fill(ATTEND_COPY["andUnder"], max=numbers.to_text(age_max))
        else:
            age_range = ""
        what = opts.get("what")
        age_text = text.fill(
            ATTEND_COPY["age"], name=first_name(player["displayName"]), age=str(age), what=what if what is not None else "camp", range=age_range
        )
        if e["ageMin"] is not None and age < e["ageMin"]:
            return {**no("too_young"), "message": age_text}
        if e["ageMax"] is not None and age > e["ageMax"]:
            return {**no("too_old"), "message": age_text}
    tiers = e["levelTiers"] if (e["levelTiers"] or []) else None
    if (e["levelSystem"] or tiers) and not junior_no_level:
        utr = (
            (player["utrDoubles"] if player["utrDoubles"] is not None else player["utrSingles"])
            if e.get("doubles")
            else (player["utrSingles"] if player["utrSingles"] is not None else player["utrDoubles"])
        )
        rating = utr if e["levelSystem"] == "utr" else (player.get(calc.LEVEL_FIELD[e["levelSystem"]]) if e["levelSystem"] else None)
        if e["levelSystem"] is not None and rating is not None:
            if e["levelMin"] is not None and rating < e["levelMin"]:
                return {**no("level_below"), "message": _rating_sentence(player, e["levelSystem"], rating, _rating_need(e))}
            if e["levelMax"] is not None and rating > e["levelMax"]:
                return {**no("level_above"), "message": _rating_sentence(player, e["levelSystem"], rating, _rating_need(e))}
            if e["requireLinkedRating"] and e["levelSystem"] == "utr" and not player["utrProfileId"]:
                return no("rating_not_linked")
        elif tiers:
            if not player["tier"]:
                return no("tier_required")
            if player["tier"] not in tiers:
                return {**no("rating_required" if e["levelSystem"] else "tier_not_allowed"), "message": _level_sentence(player, _tier_need(tiers))}
        elif e["levelSystem"] is not None and player["tier"]:
            system = {"utr": "UTR", "ntrp": "NTRP", "wtn": "WTN"}[e["levelSystem"]]
            return {**no("rating_required"), "message": _level_sentence(player, f"{system} {_rating_need(e)}")}
        else:
            return no("rating_required")
    if e.get("drawMade"):
        return no("draw_made")
    if not opts["is_open"]:
        return {"eligible": False, "waitlist": False, "reason": None, "message": None}
    if opts["seats_left"] <= 0:
        return {"eligible": True, "waitlist": True, "reason": None, "message": "Full: you’ll join the waitlist."}
    return {"eligible": True, "waitlist": False, "reason": None, "message": None}
