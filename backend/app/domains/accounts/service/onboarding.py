from __future__ import annotations

from typing import TYPE_CHECKING, Literal, TypedDict

from app.core.db import Db, tx
from app.core.errors import AppError, fail
from app.domains.accounts.family_schemas import OnboardingData
from app.domains.accounts.repo import accounts as repo
from app.domains.accounts.service.accounts import load_actor
from app.domains.accounts.service.guardians import insert_junior
from app.domains.accounts.service.levels import save_own_level
from app.domains.accounts.service.players import rename_player
from app.domains.accounts.service.usernames import claim_username, set_username
from app.domains.accounts.types import Actor
from app.domains.coaches.service.profile import create_provider
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.family_schemas import OnboardingData


ALREADY_SET_UP = "You’re already set up."


class OnboardedKid(TypedDict):
    id: str
    displayName: str


class OnboardingResult(TypedDict):
    actor: Actor
    kids: list[OnboardedKid]
    next: Literal["business", "return"]


async def complete_onboarding(db: Db, actor: Actor, data: OnboardingData, ip: str | None) -> OnboardingResult:
    if actor["onboarded"]:
        raise fail.conflict(ALREADY_SET_UP, {"reason": "already_onboarded"})
    if not data.adult:
        raise fail.bad_request(ERROR_REASONS["not_adult"], {"reason": "not_adult", "field": "adult"})
    if not data.plays_tennis and not data.books_for_kids and not data.offers_coaching and not data.offers_hitting:
        raise fail.bad_request(ERROR_REASONS["nothing_picked"], {"reason": "nothing_picked", "field": "picks"})
    if data.plays_tennis and data.level is None:
        raise fail.bad_request(ERROR_REASONS["rating_or_tier_missing"], {"reason": "level_required", "field": "level"})
    if data.goals and not data.plays_tennis:
        raise fail.bad_request("Pick “I play” to add goals.", {"reason": "goals_require_plays", "field": "goals"})
    kids = data.kids if data.books_for_kids else []
    if data.books_for_kids and not kids:
        raise fail.bad_request(ERROR_REASONS["kids_required"], {"reason": "kids_required", "field": "kids"})
    for i, kid in enumerate(kids):
        if not kid.guardian_consent:
            raise fail.bad_request(ERROR_REASONS["guardian_consent_required"], {"reason": "guardian_consent_required", "field": f"kids.{i}.guardianConsent"})
    async with tx() as t:
        claimed = await t.query(repo.CLAIM_ONBOARD, [actor["userId"]])
        if not claimed:
            raise fail.conflict(ALREADY_SET_UP, {"reason": "already_onboarded"})
        try:
            await save_own_level(t, actor, data.plays_tennis, data.level)
        except AppError as error:
            raise fail.bad_request(error.message, {**(error.details or {}), "field": "level"}) from error
        await t.query(repo.COMPLETE_ONBOARD, [actor["userId"], data.display_name, data.goals, data.city])
        await rename_player(t, actor["playerId"], data.display_name)
        if data.username:
            await set_username(t, actor["userId"], data.username)
        else:
            await claim_username(t, actor["userId"], data.display_name)
        added: list[OnboardedKid] = []
        for i, kid in enumerate(kids):
            kid_id = await insert_junior(
                t,
                {"userId": actor["userId"], "displayName": data.display_name},
                kid,
                ip,
                f"kids.{i}",
            )
            added.append({"id": kid_id, "displayName": kid.display_name or kid.name or ""})
        if data.offers_coaching or data.offers_hitting:
            await create_provider(
                t,
                {**actor, "displayName": data.display_name, "adultConfirmed": True},
                offers_coaching=data.offers_coaching or False,
                offers_hitting=data.offers_hitting or False,
            )
    fresh = await load_actor(db, actor["userId"])
    assert fresh is not None
    return {"actor": fresh, "kids": added, "next": "business" if data.offers_coaching or data.offers_hitting else "return"}
