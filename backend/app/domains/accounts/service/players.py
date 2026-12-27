from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one, update_row
from app.core.errors import fail
from app.core.text import fill, split_words
from app.core.unset import UNSET
from app.domains.accounts.family_copy import FAMILY_COPY
from app.domains.accounts.family_schemas import PlayerChanges
from app.domains.accounts.repo import players as repo
from app.shared.time import today_in
from app.shared.wording import DEFAULT_TIME_ZONE, JUNIOR_TIERS, TIER_LABELS, TIERS

if TYPE_CHECKING:
    from app.domains.accounts.types import (
        Actor,
        BirthDateSource,
        FamilyPlayer,
        LevelKey,
        LevelPatch,
        Player,
        ProfileKey,
        Rating,
        RatingColumns,
        RatingKey,
        ResolveOpts,
        TierOption,
    )

_LEVEL_KEYS: tuple[LevelKey, ...] = ("utrSingles", "utrDoubles", "ntrp", "wtn", "utrProfileId", "tier")

LEVEL_SNAKE = {"utrSingles": "utr_singles", "utrDoubles": "utr_doubles", "ntrp": "ntrp", "wtn": "wtn", "utrProfileId": "utr_profile_id", "tier": "tier"}


def player_ratings(p: RatingColumns) -> list[Rating]:
    source = "utr_profile_linked" if p.get("utrProfileId") else "self_reported"
    out: list[Rating] = []
    singles = p.get("utrSingles")
    if singles is not None:
        out.append({"system": "utr_singles", "value": singles, "source": source})
    doubles = p.get("utrDoubles")
    if doubles is not None:
        out.append({"system": "utr_doubles", "value": doubles, "source": source})
    ntrp = p.get("ntrp")
    if ntrp is not None:
        out.append({"system": "ntrp", "value": ntrp, "source": "self_reported"})
    wtn = p.get("wtn")
    if wtn is not None:
        out.append({"system": "wtn", "value": wtn, "source": "self_reported"})
    return out


def has_level(p: RatingColumns) -> bool:
    return (
        p.get("utrSingles") is not None or p.get("utrDoubles") is not None or p.get("ntrp") is not None or p.get("wtn") is not None or p.get("tier") is not None
    )


def _pick_float(current: Player | LevelPatch | None, data: LevelPatch, key: RatingKey) -> float | None:
    if key in data:
        return data[key]
    if current is None:
        return None
    return current.get(key)


def _pick_str(current: Player | LevelPatch | None, data: LevelPatch, key: ProfileKey) -> str | None:
    if key in data:
        return data[key]
    if current is None:
        return None
    return current.get(key)


def resolve_level(current: Player | LevelPatch | None, data: LevelPatch, opts: ResolveOpts) -> LevelPatch:
    nxt: LevelPatch = {
        "utrSingles": _pick_float(current, data, "utrSingles"),
        "utrDoubles": _pick_float(current, data, "utrDoubles"),
        "ntrp": _pick_float(current, data, "ntrp"),
        "wtn": _pick_float(current, data, "wtn"),
        "utrProfileId": _pick_str(current, data, "utrProfileId"),
        "tier": _pick_str(current, data, "tier"),
    }
    rated = nxt["utrSingles"] is not None or nxt["utrDoubles"] is not None or nxt["ntrp"] is not None or nxt["wtn"] is not None
    if rated and nxt["tier"]:
        if data.get("tier"):
            raise fail.bad_request("A level is only for players without a rating.", {"reason": "tier_with_rating"})
        nxt["tier"] = None
    if nxt["tier"] and nxt["tier"] in JUNIOR_TIERS and not opts.get("junior"):
        raise fail.bad_request("Red, orange and green ball are for juniors.", {"reason": "tier_juniors_only"})
    after = rated or nxt["tier"] is not None
    if not after and current and has_level(current):
        if opts.get("junior"):
            return {"utrSingles": None, "utrDoubles": None, "ntrp": None, "wtn": None, "utrProfileId": None, "tier": "beginner"}
        raise fail.bad_request("A player needs a rating or a level. Add another before removing this one.", {"reason": "rating_or_tier_required"})
    if not after and opts.get("required"):
        raise fail.bad_request("Add a rating or a level.", {"reason": "rating_or_tier_missing"})
    return nxt


async def get_player(db: Db, player_id: str) -> Player | None:
    return await maybe_one(db, repo.BY_ID, [player_id])


async def require_managed_player(db: Db, actor: Actor, player_id: str) -> Player:
    player = await maybe_one(db, repo.MANAGED_BY_ID, [player_id])
    if player is None:
        raise fail.not_found("Player")
    if player["userId"] != actor["userId"] and player["guardianUserId"] != actor["userId"]:
        raise fail.forbidden()
    return player


async def lock_live_player(t: Db, player_id: str) -> None:
    if not await maybe_one(t, repo.LIVE_LOCK, [player_id]):
        raise fail.not_found("Player")


async def list_family(db: Db, actor: Actor) -> list[FamilyPlayer]:
    now = clock.business_now()
    rows = await db.query(repo.FAMILY_LIST, [actor["userId"], now])
    today = now.date().isoformat()
    ids = [row["id"] for row in rows]
    open_requests = await db.query(repo.OPEN_REQUESTS, [ids]) if ids else []
    coaches = await db.query(repo.CHILD_COACHES, [ids, actor["userId"]]) if ids else []
    by_player: dict[str, list] = {}
    for request in open_requests:
        by_player.setdefault(request["playerId"], []).append({"coachName": request["coachName"], "providerId": request["providerId"]})
    coach_by_player: dict[str, list] = {}
    for coach in coaches:
        coach_by_player.setdefault(coach["playerId"], []).append({"providerId": coach["providerId"], "name": coach["name"]})
    return [
        {
            "id": row["id"],
            "userId": row["userId"],
            "guardianUserId": row["guardianUserId"],
            "displayName": row["displayName"],
            "birthDate": row["birthDate"],
            "birthYear": row["birthYear"],
            "age": display_age(row, today),
            "gender": row["gender"],
            "utrSingles": row["utrSingles"],
            "utrDoubles": row["utrDoubles"],
            "ntrp": row["ntrp"],
            "wtn": row["wtn"],
            "utrProfileId": row["utrProfileId"],
            "tier": row["tier"],
            "ratings": player_ratings(row),
            "needsRatingOrTier": not has_level(row),
            "photoUrl": row["photoUrl"],
            "upcomingCount": row["upcomingCount"],
            "settling": row["settling"],
            "openRequests": by_player.get(row["id"], []),
            "coaches": coach_by_player.get(row["id"], []),
        }
        for row in rows
    ]


async def tier_options(db: Db, actor: Actor | None, player_id: str | None, junior: bool) -> list[TierOption]:
    for_junior = junior
    if player_id:
        if actor is None:
            raise fail.unauthorized()
        for_junior = (await require_managed_player(db, actor, player_id))["guardianUserId"] is not None
    return [{"value": value, "label": TIER_LABELS[value], "juniorsOnly": value in JUNIOR_TIERS} for value in TIERS if for_junior or value not in JUNIOR_TIERS]


def age_on(birth_date: str, on_date: str) -> int:
    by, bm, bd = (int(part) for part in birth_date.split("-"))
    y, m, d = (int(part) for part in on_date.split("-"))
    return y - by - (1 if m < bm or (m == bm and d < bd) else 0)


def effective_birth_date(p: BirthDateSource) -> str | None:
    if p.get("birthDate"):
        return p["birthDate"]
    if p.get("birthYear") is not None:
        return f"{p['birthYear']}-12-31"
    return None


def display_age(p: BirthDateSource, on_date: str) -> int | None:
    birth_year = p.get("birthYear")
    if birth_year is None and p.get("birthDate"):
        birth_year = int(str(p["birthDate"])[:4])
    if birth_year is None:
        return None
    return int(on_date[:4]) - birth_year


def junior_for_price(p: Player, on_date: str) -> bool:
    if p.get("guardianUserId") is None:
        return False
    age = display_age(p, on_date)
    return age is None or age < 18


async def ensure_first_name_free(db: Db, guardian_user_id: str, display_name: str, exclude_id: str | None = None) -> None:
    first = (split_words(display_name) or [""])[0]
    for sibling in await db.query(repo.SIBLING_NAMES, [guardian_user_id]):
        if sibling["id"] != exclude_id and (split_words(sibling["name"]) or [""])[0].lower() == first.lower():
            raise fail.conflict(fill(FAMILY_COPY["duplicateName"], first=first), {"reason": "junior_duplicate_name", "field": "displayName"})


def check_junior_birth(birth_date: str | None, birth_year: int | None, field: str | None = None) -> None:
    extra = {"field": field} if field else {}
    if birth_year is not None:
        age = int(today_in(DEFAULT_TIME_ZONE)[:4]) - birth_year
        if age < 1:
            raise fail.bad_request(FAMILY_COPY["birthYearTooYoung"], {"reason": "birth_year_too_young", **extra})
        if age > 17:
            raise fail.bad_request("Players 18 and older should make their own account.", {"reason": "birth_date_adult", **extra})
        return
    assert birth_date is not None
    age = int(today_in(DEFAULT_TIME_ZONE)[:4]) - int(birth_date[:4])
    if age < 0:
        raise fail.bad_request("Birth date is in the future.", {"reason": "birth_date_invalid", **extra})
    if age < 1:
        raise fail.bad_request(FAMILY_COPY["birthYearTooYoung"], {"reason": "birth_year_too_young", **extra})
    if age >= 18:
        raise fail.bad_request("Players 18 and older should make their own account.", {"reason": "birth_date_adult", **extra})


async def update_player(db: Db, actor: Actor, player_id: str, data: PlayerChanges) -> Player:
    player = await require_managed_player(db, actor, player_id)
    date_set = "birth_date" in data.model_fields_set
    year_set = "birth_year" in data.model_fields_set
    if date_set and year_set and data.birth_date is not None and data.birth_year is not None:
        raise fail.bad_request("Give either a birth date or a birth year.", {"reason": "birth_required"})
    birth_date: Any = UNSET
    birth_year: Any = UNSET
    if date_set:
        birth_date = data.birth_date
        if data.birth_date is not None:
            birth_year = None
    if year_set:
        birth_year = data.birth_year
        if data.birth_year is not None:
            birth_date = None
    if player["guardianUserId"] and (date_set or year_set):
        after_date = player["birthDate"] if birth_date is UNSET else birth_date
        after_year = player["birthYear"] if birth_year is UNSET else birth_year
        if after_date is None and after_year is None:
            raise fail.bad_request("Juniors need a birth date.")
        check_junior_birth(after_date, after_year)
    elif year_set and data.birth_year is not None and data.birth_year > int(today_in(DEFAULT_TIME_ZONE)[:4]):
        raise fail.bad_request(FAMILY_COPY["birthYearFuture"], {"reason": "birth_date_invalid"})
    level_in: LevelPatch = {}
    for camel, snake in LEVEL_SNAKE.items():
        if snake in data.model_fields_set:
            level_in[camel] = getattr(data, snake)
    level = resolve_level(player, level_in, {"junior": player["guardianUserId"] is not None, "required": False})
    await update_row(
        db,
        "players",
        player["id"],
        {
            "birth_date": birth_date,
            "birth_year": birth_year,
            "gender": data.gender if "gender" in data.model_fields_set else UNSET,
            "utr_singles": level["utrSingles"],
            "utr_doubles": level["utrDoubles"],
            "ntrp": level["ntrp"],
            "wtn": level["wtn"],
            "utr_profile_id": level["utrProfileId"],
            "tier": level["tier"],
        },
    )
    if player["userId"] and has_level(level):
        await db.query(repo.PLAYS_TENNIS, [player["userId"]])
    if data.display_name:
        if player["guardianUserId"]:
            await rename_junior(db, player, data.display_name)
        else:
            await rename_player(db, player["id"], data.display_name)
    fresh = await get_player(db, player["id"])
    assert fresh is not None
    return fresh


async def rename_junior(db: Db, player: Player, display_name: str) -> None:
    assert player["guardianUserId"] is not None
    words = split_words(display_name)
    if len(words) == 1:
        [guardian] = await db.query(repo.GUARDIAN_NAME, [player["guardianUserId"]])
        parent_words = split_words(guardian["name"])
        if len(parent_words) > 1:
            display_name = f"{words[0]} {parent_words[-1]}"
    old_first = (split_words(player["displayName"]) or [""])[0]
    new_first = (split_words(display_name) or [""])[0]
    if new_first.lower() != old_first.lower():
        await ensure_first_name_free(db, player["guardianUserId"], display_name, player["id"])
    await rename_player(db, player["id"], display_name)


async def rename_player(db: Db, player_id: str, name: str) -> None:
    rows = await db.query(repo.RENAME_PLAYER, [player_id, name])
    if rows and rows[0]["userId"]:
        await update_row(db, "users", rows[0]["userId"], {"display_name": name})
    await db.query(repo.BOOKING_NAMES, [player_id, name])
    await db.query(repo.REGISTRATION_NAMES, [player_id, name])


async def forget_players_in_bookings(db: Db, player_ids: list[str]) -> None:
    if player_ids:
        await db.query(repo.FORGET_NAMES, [player_ids])
