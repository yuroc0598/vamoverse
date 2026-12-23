from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one, update_row
from app.core.errors import fail
from app.core.unset import UNSET
from app.domains.accounts.family_schemas import PlayerChanges
from app.domains.accounts.repo import players as repo
from app.shared.wording import JUNIOR_TIERS, TIER_LABELS, TIERS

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
    rows = await db.query(repo.FAMILY_LIST, [actor["userId"]])
    return [
        {
            "id": row["id"],
            "userId": row["userId"],
            "guardianUserId": row["guardianUserId"],
            "displayName": row["displayName"],
            "birthDate": row["birthDate"],
            "birthYear": row["birthYear"],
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


async def update_player(db: Db, actor: Actor, player_id: str, data: PlayerChanges) -> Player:
    player = await require_managed_player(db, actor, player_id)
    if player["guardianUserId"] and "birth_date" in data.model_fields_set and data.birth_date is None:
        raise fail.bad_request("Juniors need a birth date.")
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
            "birth_date": data.birth_date if "birth_date" in data.model_fields_set else UNSET,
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
        await rename_player(db, player["id"], data.display_name)
    fresh = await get_player(db, player["id"])
    assert fresh is not None
    return fresh


async def rename_player(db: Db, player_id: str, name: str) -> None:
    rows = await db.query(repo.RENAME_PLAYER, [player_id, name])
    if rows and rows[0]["userId"]:
        await update_row(db, "users", rows[0]["userId"], {"display_name": name})
    await db.query(repo.BOOKING_NAMES, [player_id, name])
    await db.query(repo.REGISTRATION_NAMES, [player_id, name])


async def forget_players_in_bookings(db: Db, player_ids: list[str]) -> None:
    if player_ids:
        await db.query(repo.FORGET_NAMES, [player_ids])
