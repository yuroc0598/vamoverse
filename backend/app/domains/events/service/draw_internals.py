from __future__ import annotations

import math
import random
from functools import cmp_to_key
from typing import TYPE_CHECKING, Literal, TypeVar

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.core.numbers import round_half_up
from app.domains.accounts.service.players import player_ratings
from app.domains.events.repo import draws as repo
from app.domains.events.service.bracket import first_round, next_power_of_two, round_robin
from app.shared.names import first_name
from app.shared.wording import TIERS

if TYPE_CHECKING:
    from app.domains.events.types import BookerRow, DivisionRow, DrawEntry, EntrantRow, MatchRow, MatchTiebreak, SetScore


async def entrants(db: Db, option_id: str, seeded: bool) -> list[EntrantRow]:
    return await db.query(repo.entrants_sql(seeded), [option_id])


def rating_for(row: EntrantRow, system: Literal["utr", "ntrp", "wtn"], doubles: bool) -> float | None:
    if system == "utr":
        if doubles:
            value = row["utrDoubles"] if row["utrDoubles"] is not None else row["utrSingles"]
        else:
            value = row["utrSingles"] if row["utrSingles"] is not None else row["utrDoubles"]
        return value if value is not None else None
    return row[system]


async def division_entries(db: Db, division: DivisionRow, seeded: bool = False) -> tuple[list[DrawEntry], list[EntrantRow]]:
    rows = await entrants(db, division["id"], seeded)
    doubles = division.get("format") == "doubles"
    system = division.get("levelSystem") or "utr"
    by_id = {row["id"]: row for row in rows}
    seen: set[str] = set()
    entries: list[DrawEntry] = []
    unpaired: list[EntrantRow] = []
    for row in rows:
        if row["id"] in seen:
            continue
        if doubles:
            partner_id = row.get("partnerId")
            partner = by_id.get(partner_id) if partner_id else None
            team = [row, partner] if partner else None
        else:
            team = [row]
        if team is None:
            unpaired.append(row)
            continue
        for member in team:
            seen.add(member["id"])
        team = sorted(team, key=lambda member: member["id"])
        values = [value for value in (rating_for(member, system, doubles) for member in team) if value is not None]
        entries.append(
            {
                "key": "+".join(member["id"] for member in team),
                "names": [member["playerName"] for member in team],
                "ratings": [player_ratings(member) for member in team],
                "tiers": [member.get("tier") for member in team],
                "seedRating": round_half_up(sum(values) / len(values) * 100) / 100 if len(values) == len(team) else None,
                "seed": team[0].get("seed"),
                "registrationIds": [member["id"] for member in team],
                "noPhotos": [not member.get("photoConsent") for member in team],
            }
        )
    return entries, unpaired


def seed_by_rating(entries: list[DrawEntry], system: str) -> list[DrawEntry]:
    def tier_rank(entry: DrawEntry) -> int:
        return max([TIERS.index(tier) if tier else -1 for tier in entry["tiers"]])

    def compare(x: DrawEntry, y: DrawEntry) -> int:
        if x["seedRating"] is not None and y["seedRating"] is not None:
            diff = x["seedRating"] - y["seedRating"] if system == "wtn" else y["seedRating"] - x["seedRating"]
            return (diff > 0) - (diff < 0)
        if x["seedRating"] is not None:
            return -1
        if y["seedRating"] is not None:
            return 1
        return tier_rank(y) - tier_rank(x)

    return sorted(shuffle(entries), key=cmp_to_key(compare))


_Shuffled = TypeVar("_Shuffled")


def shuffle(items: list[_Shuffled]) -> list[_Shuffled]:
    shuffled = [*items]
    for i in range(len(shuffled) - 1, 0, -1):
        j = math.floor(random.random() * (i + 1))
        shuffled[i], shuffled[j] = shuffled[j], shuffled[i]
    return shuffled


async def build_matches(db: Db, option_id: str, draw_format: str, seeded: list[DrawEntry]) -> None:
    await db.query(repo.DELETE_MATCHES, [option_id])
    for i, entry in enumerate(seeded):
        await db.query(repo.SET_SEED, [entry["registrationIds"], i + 1])
    if draw_format == "round_robin":
        for r, matches in enumerate(round_robin(seeded)):
            for p, (a, b) in enumerate(matches):
                await db.query(repo.INSERT_MATCH_RR, [new_id("mat"), option_id, r + 1, p + 1, a["key"], b["key"]])
        return
    size = next_power_of_two(len(seeded))
    rounds = int(math.log2(size))
    ids: dict[int, list[str]] = {}
    for r in range(rounds, 0, -1):
        ids[r] = []
        count = size // 2**r
        for p in range(1, count + 1):
            match_id = new_id("mat")
            nxt = ids[r + 1][math.ceil(p / 2) - 1] if r < rounds else None
            await db.query(repo.INSERT_MATCH_SE, [match_id, option_id, r, p, nxt, ("a" if p % 2 else "b") if nxt else None])
            ids[r].append(match_id)
    for p, (a, b) in enumerate(first_round(seeded)):
        await db.query(repo.SET_ENTRIES, [ids[1][p], a["key"] if a else "bye", b["key"] if b else "bye"])
        if not a or not b:
            winner = "a" if a else "b"
            await db.query(repo.SET_BYE, [ids[1][p], winner])
            await advance(db, ids[1][p])


async def advance(db: Db, match_id: str) -> None:
    m = await maybe_one(db, repo.ADVANCE_GET, [match_id])
    if not m or not m.get("next") or not m.get("slot"):
        return
    key = m["a"] if m.get("winner") == "a" else (m["b"] if m.get("winner") == "b" else None)
    await db.query(repo.advance_set(m["slot"]), [m["next"], key])
    nxt = await require_match(db, m["next"])
    if nxt["status"] == "completed" or not nxt["a"] or not nxt["b"]:
        return
    a_out = await is_out(db, nxt["a"])
    b_out = await is_out(db, nxt["b"])
    if a_out != b_out:
        await db.query(repo.WALKOVER_NEXT, [nxt["id"], "b" if a_out else "a"])
        await advance(db, nxt["id"])


async def is_out(db: Db, key: str) -> bool:
    if key == "bye":
        return False
    return bool(await maybe_one(db, repo.IS_OUT, [key.split("+")]))


async def bookers_of(db: Db, keys: list[str | None]) -> list[BookerRow]:
    ids = [part for key in keys if key and key != "bye" for part in key.split("+")]
    if not ids:
        return []
    return await db.query(repo.BOOKERS_OF, [ids])


def whose_match(booker: BookerRow) -> str:
    return "Your match" if booker["you"] else f"{first_name(booker['whose'])}’s match"


async def require_match(db: Db, match_id: str) -> MatchRow:
    m = await maybe_one(db, repo.MATCH_BY_ID, [match_id])
    if m is None:
        raise fail.not_found("Match")
    return m


def validate_sets(
    sets: list[SetScore] | None, winner: Literal["a", "b"], outcome: Literal["default", "completed", "retired", "walkover"], tb: MatchTiebreak | None
) -> None:
    if outcome == "walkover" or outcome == "default":
        return
    if not sets:
        raise fail.bad_request("Enter the set scores.", {"reason": "score_invalid"})
    for s in sets:
        if s["a"] < 0 or s["b"] < 0 or s["a"] > 7 or s["b"] > 7 or (s["a"] == s["b"] and outcome != "retired"):
            raise fail.bad_request("Check the set scores.", {"reason": "score_invalid"})
    if outcome == "completed":

        def won(side: str) -> int:
            return sum(1 for s in sets if (s["a"] > s["b"] if side == "a" else s["b"] > s["a"])) + (
                1 if tb and (tb["a"] > tb["b"] if side == "a" else tb["b"] > tb["a"]) else 0
            )

        if won(winner) <= won("b" if winner == "a" else "a"):
            raise fail.bad_request("The winner has to win more sets.", {"reason": "score_invalid"})
