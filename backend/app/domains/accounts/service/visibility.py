from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.accounts.repo import visibility as repo

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, VisibilitySettings, VisibilitySwitch

BASE_LINES = ("aboutMe", "city", "rating", "followCounts")

COACH_LINES = ("prices", "homeCourts", "credentials", "openClasses")

ALL_LINES = (*BASE_LINES, *COACH_LINES, "family")

COLUMN_LINES = {"credentials": "show_credentials", "openClasses": "show_upcoming"}


async def _applicable_lines(db: Db, owner_id: str) -> list[str]:
    lines: list[str] = list(BASE_LINES)
    if await maybe_one(db, repo.PROVIDER_OF_OWNER, [owner_id]):
        lines.extend(COACH_LINES)
    if await maybe_one(db, repo.HAS_JUNIOR, [owner_id]):
        lines.append("family")
    return lines


def display_area(lines: Mapping[str, bool] | None, area: str | None) -> str | None:
    return area if (lines or {}).get("city", True) else None


def class_place(lines: Mapping[str, bool] | None, location: str | None) -> str | None:
    return location if (lines or {}).get("homeCourts", True) else None


async def readable_lines(db: Db, reader_id: str, owner_id: str) -> dict[str, bool]:
    stored = {row["line"]: row["visible"] for row in await db.query(repo.LINES_OF, [owner_id])}
    lines = await _applicable_lines(db, owner_id)
    if reader_id == owner_id:
        return dict.fromkeys(lines, True)
    out = {key: stored.get(key, key != "family") for key in lines}
    if not out["rating"] and await maybe_one(db, repo.COACHES_FAMILY, [reader_id, owner_id]):
        out["rating"] = True
    return out


async def readable_lines_many(db: Db, reader_id: str, owner_ids: list[str]) -> dict[str, dict[str, bool]]:
    owners = list(dict.fromkeys(owner_ids))
    if not owners:
        return {}
    stored: dict[str, dict[str, bool]] = {owner: {} for owner in owners}
    for row in await db.query(repo.LINES_OF_MANY, [owners]):
        stored[row["owner"]][row["line"]] = row["visible"]
    coaches = {row["owner"] for row in await db.query(repo.PROVIDERS_OF_MANY, [owners])}
    parents = {row["owner"] for row in await db.query(repo.JUNIORS_OF_MANY, [owners])}
    families = {row["owner"] for row in await db.query(repo.COACH_FAMILIES_MANY, [reader_id, owners])} if reader_id else set()
    out = {}
    for owner in owners:
        lines: list[str] = list(BASE_LINES)
        if owner in coaches:
            lines.extend(COACH_LINES)
        if owner in parents:
            lines.append("family")
        if owner == reader_id:
            out[owner] = dict.fromkeys(lines, True)
            continue
        visible = {key: stored[owner].get(key, key != "family") for key in lines}
        if not visible["rating"] and owner in families:
            visible["rating"] = True
        out[owner] = visible
    return out


async def visibility_settings(db: Db, owner_id: str) -> VisibilitySettings:
    stored = {row["line"]: row["visible"] for row in await db.query(repo.LINES_OF, [owner_id])}
    lines = await _applicable_lines(db, owner_id)
    coached = await maybe_one(db, repo.HAS_COACH_AS_PLAYER, [owner_id]) is not None
    switches: list[VisibilitySwitch] = [
        {"key": key, "visible": stored.get(key, key != "family"), "note": "coaches_still_see_rating" if key == "rating" and coached else None} for key in lines
    ]
    return {"switches": switches}


async def update_visibility_settings(db: Db, actor: Actor, patch: dict[str, bool]) -> VisibilitySettings:
    lines = await _applicable_lines(db, actor["userId"])
    for key in patch:
        if key not in ALL_LINES:
            raise fail.bad_request(f"There is no switch called {key}.", {"reason": "unknown_switch", "field": key})
        if key not in lines:
            raise fail.bad_request("That switch isn’t on your page.", {"reason": "not_applicable", "field": key})
    async with tx() as t:
        for key, visible in patch.items():
            await t.query(repo.SET_LINE, [actor["userId"], key, visible])
            if key in COLUMN_LINES and actor["providerId"] is not None:
                await t.query(repo.MIRROR_COLUMN_SQL[COLUMN_LINES[key]], [actor["providerId"], visible])
        return await visibility_settings(t, actor["userId"])
