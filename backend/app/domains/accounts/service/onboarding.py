from __future__ import annotations

from typing import TYPE_CHECKING, Literal, TypedDict

from app.core.db import Db, tx, update_row
from app.core.errors import AppError, fail
from app.core.text import split_words
from app.domains.accounts.family_schemas import OnboardingData, SetupLater
from app.domains.accounts.repo import accounts as repo
from app.domains.accounts.repo import players as players_repo
from app.domains.accounts.service.accounts import load_actor
from app.domains.accounts.service.guardians import insert_junior
from app.domains.accounts.service.levels import save_own_level
from app.domains.accounts.service.players import LEVEL_SNAKE, get_player, rename_player, resolve_level
from app.domains.accounts.service.setup_state import setup_step
from app.domains.accounts.service.usernames import claim_username, set_username
from app.domains.accounts.types import Actor
from app.domains.coaches.service.profile import create_provider
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.family_schemas import OnboardingData, SetupLater
    from app.domains.accounts.types import LevelPatch


ALREADY_SET_UP = "You’re already set up."

SETUP_ROLES = {"parent": "booksForKids", "player": "playsTennis", "coach": "offersCoaching", "hitter": "offersHitting"}


class OnboardedKid(TypedDict):
    id: str
    displayName: str


class OnboardingResult(TypedDict):
    actor: Actor
    kids: list[OnboardedKid]
    next: Literal["business", "return"]


async def _refresh_kid(t: Db, kid_id: str, kid, index: int) -> None:
    given = kid.model_fields_set
    patch: dict = {}
    if "level" in given:
        player = await get_player(t, kid_id)
        level_in: LevelPatch = {}
        if kid.level is not None:
            for camel, snake in LEVEL_SNAKE.items():
                if snake in kid.level.model_fields_set:
                    level_in[camel] = getattr(kid.level, snake)
        try:
            level = resolve_level(player, level_in, {"junior": True, "required": False})
        except AppError as error:
            raise fail.bad_request(error.message, {**(error.details or {}), "field": f"kids.{index}.level"}) from error
        patch.update(
            {
                "utr_singles": level["utrSingles"],
                "utr_doubles": level["utrDoubles"],
                "ntrp": level["ntrp"],
                "wtn": level["wtn"],
                "utr_profile_id": level["utrProfileId"],
                "tier": level["tier"],
            }
        )
    if "gender" in given:
        patch["gender"] = kid.gender
    if "interests" in given:
        patch["interests"] = kid.interests or []
    if patch:
        await update_row(t, "players", kid_id, patch)


async def _added_kids(t: Db, actor: Actor, display_name: str, kids: list, ip: str | None) -> list[OnboardedKid]:
    added: list[OnboardedKid] = []
    siblings = await t.query(players_repo.SIBLING_IDENTITY, [actor["userId"]]) if kids else []
    known = {(s["name"].lower(), str(s["year"]) if s["year"] is not None else str(s["date"])[:4] if s["date"] else None): s["id"] for s in siblings}
    parent_words = split_words(display_name)
    for i, kid in enumerate(kids):
        if not kid.guardian_consent:
            raise fail.bad_request(ERROR_REASONS["guardian_consent_required"], {"reason": "guardian_consent_required", "field": f"kids.{i}.guardianConsent"})
        given = kid.display_name or kid.name or ""
        words = split_words(given)
        stored = f"{words[0]} {parent_words[-1]}" if len(words) == 1 and len(parent_words) > 1 else given
        year = kid.birth_year if kid.birth_year is not None else kid.birth_date[:4] if kid.birth_date else None
        if isinstance(year, int):
            year = str(year)
        if (stored.lower(), year) in known:
            kid_id = known[(stored.lower(), year)]
            await _refresh_kid(t, kid_id, kid, i)
            added.append({"id": kid_id, "displayName": given})
            continue
        kid_id = await insert_junior(t, {"userId": actor["userId"], "displayName": display_name}, kid, ip, f"kids.{i}")
        added.append({"id": kid_id, "displayName": kid.display_name or kid.name or ""})
    return added


async def setup_later(db: Db, actor: Actor, data: SetupLater, ip: str | None) -> OnboardingResult:
    if actor["onboarded"] and not actor["setupOpen"]:
        raise fail.conflict(ALREADY_SET_UP, {"reason": "already_onboarded"})
    if not data.adult:
        raise fail.bad_request(ERROR_REASONS["not_adult"], {"reason": "not_adult", "field": "adult"})
    given = data.model_fields_set
    picked = set(data.roles) if "roles" in given else set()
    if "roles" in given and not picked:
        picked = {"player"}
    stored_roles = actor["setupData"] or {}
    plays = "player" in picked or bool(stored_roles.get("playsTennis"))
    if data.goals and not plays:
        raise fail.bad_request("Pick “I play” to add goals.", {"reason": "goals_require_plays", "field": "goals"})
    roles = {SETUP_ROLES[r]: True for r in picked} if "roles" in given else {}
    goals = list(data.goals) if "goals" in given and data.goals else None
    async with tx() as t:
        await t.query(
            repo.SAVE_SETUP,
            [actor["userId"], data.display_name if "display_name" in given else None, goals, data.city if "city" in given else None, roles],
        )
        name = data.display_name or actor["displayName"]
        if data.level is not None and plays:
            try:
                await save_own_level(t, actor, True, data.level)
            except AppError as error:
                raise fail.bad_request(error.message, {**(error.details or {}), "field": "level"}) from error
        else:
            await t.query(repo.SAVE_PLAYS_TENNIS, [actor["userId"], plays])
        added = await _added_kids(t, actor, name, list(data.kids), ip)
        offers = "coach" in picked or "hitter" in picked
        if offers and actor["providerId"] is None:
            await create_provider(
                t,
                {**actor, "displayName": name, "adultConfirmed": True},
                offers_coaching="coach" in picked,
                offers_hitting="hitter" in picked,
            )
        if await setup_step(t, actor["userId"]) is None:
            await t.query(repo.CLOSE_SETUP, [actor["userId"]])
    fresh = await load_actor(db, actor["userId"])
    assert fresh is not None
    return {"actor": fresh, "kids": added, "next": "return"}


async def complete_onboarding(db: Db, actor: Actor, data: OnboardingData, ip: str | None) -> OnboardingResult:
    if actor["onboarded"] and not actor["setupOpen"]:
        raise fail.conflict(ALREADY_SET_UP, {"reason": "already_onboarded"})
    if not data.adult:
        raise fail.bad_request(ERROR_REASONS["not_adult"], {"reason": "not_adult", "field": "adult"})
    stored = actor["setupData"] or {}
    plays = bool(data.plays_tennis) or bool(stored.get("playsTennis"))
    books = bool(data.books_for_kids) or bool(stored.get("booksForKids"))
    offers_coaching = bool(data.offers_coaching) or bool(stored.get("offersCoaching"))
    offers_hitting = bool(data.offers_hitting) or bool(stored.get("offersHitting"))
    if not actor["setupOpen"]:
        if not data.plays_tennis and not data.books_for_kids and not data.offers_coaching and not data.offers_hitting:
            raise fail.bad_request(ERROR_REASONS["nothing_picked"], {"reason": "nothing_picked", "field": "picks"})
        if data.goals and not data.plays_tennis:
            raise fail.bad_request("Pick “I play” to add goals.", {"reason": "goals_require_plays", "field": "goals"})
        if data.books_for_kids and not data.kids:
            raise fail.bad_request(ERROR_REASONS["kids_required"], {"reason": "kids_required", "field": "kids"})
    elif data.goals and not plays:
        raise fail.bad_request("Pick “I play” to add goals.", {"reason": "goals_require_plays", "field": "goals"})
    kids = list(data.kids) if data.books_for_kids else []
    async with tx() as t:
        if not actor["onboarded"]:
            claimed = await t.query(repo.CLAIM_ONBOARD, [actor["userId"]])
            if not claimed:
                raise fail.conflict(ALREADY_SET_UP, {"reason": "already_onboarded"})
        try:
            if data.level is not None and plays:
                await save_own_level(t, actor, True, data.level)
            else:
                await t.query(repo.SAVE_PLAYS_TENNIS, [actor["userId"], plays])
        except AppError as error:
            raise fail.bad_request(error.message, {**(error.details or {}), "field": "level"}) from error
        await t.query(repo.COMPLETE_ONBOARD, [actor["userId"], data.display_name, list(data.goals) or None, data.city])
        await t.query(
            repo.SAVE_ROLES,
            [actor["userId"], {"playsTennis": plays, "booksForKids": books, "offersCoaching": offers_coaching, "offersHitting": offers_hitting}],
        )
        await rename_player(t, actor["playerId"], data.display_name)
        if data.username:
            await set_username(t, actor["userId"], data.username)
        else:
            await claim_username(t, actor["userId"], data.display_name)
        added = await _added_kids(t, actor, data.display_name, kids, ip)
        if (offers_coaching or offers_hitting) and actor["providerId"] is None:
            await create_provider(
                t,
                {**actor, "displayName": data.display_name, "adultConfirmed": True},
                offers_coaching=offers_coaching,
                offers_hitting=offers_hitting,
            )
        step = await setup_step(t, actor["userId"])
        if step is None:
            if actor["setupOpen"]:
                await t.query(repo.CLOSE_SETUP, [actor["userId"]])
        elif step in ("about", "offerings") and not actor["setupOpen"]:
            await t.query(repo.OPEN_SETUP, [actor["userId"]])
    fresh = await load_actor(db, actor["userId"])
    assert fresh is not None
    offers = offers_coaching or offers_hitting
    return {"actor": fresh, "kids": added, "next": "business" if offers else "return"}
