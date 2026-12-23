from __future__ import annotations

import re
from typing import TYPE_CHECKING

from app.core import text as core_text
from app.core.db import Db, maybe_one
from app.core.whitespace import SPACE
from app.domains.accounts.service.accounts import normalize_phone
from app.domains.find.repo import players as players_repo
from app.domains.find.repo.player_visibility import ADULT_VISIBLE_USERS_SQL, CAN_SEE_SQL, PHONE_CONNECTED_SQL

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.find.types import PersonSearchRow, PlayerRole, PlayerTarget

_PHONE_CHARS = re.compile(f"^[0-9{re.escape(SPACE)}()+.-]+$")
_NON_DIGITS = re.compile(r"\D", re.ASCII)
_EMAIL = re.compile(r"\A\S+@\S+\.\S+\Z")


def player_target(r: PersonSearchRow) -> PlayerTarget:
    if r.get("providerId") and r.get("slug"):
        return {"kind": "provider", "slug": r["slug"], "userId": None, "href": f"/p/{r['slug']}"}
    return {"kind": "adult", "slug": None, "userId": r["userId"], "href": f"/players/{r['userId']}"}


async def can_see(db: Db, viewer: Actor, user_id: str) -> bool:
    return bool(await maybe_one(db, CAN_SEE_SQL, [viewer["userId"], user_id]))


async def adult_visible_users(db: Db, viewer_user_id: str, is_provider: bool, user_ids: list[str]) -> set[str]:
    unique = list(dict.fromkeys(user_ids))
    if not unique:
        return set()
    rows = await db.query(
        ADULT_VISIBLE_USERS_SQL,
        [viewer_user_id, unique, is_provider],
    )
    return {r["userId"] for r in rows}


def phone_of(query: str) -> str | None:
    if not _PHONE_CHARS.search(query) or len(_NON_DIGITS.sub("", query)) < 10:
        return None
    try:
        return normalize_phone(query)
    except Exception:
        return None


def email_of(query: str) -> str | None:
    lowered = core_text.trim(query).lower()
    if not _EMAIL.search(lowered):
        return None
    return lowered


def phone_digits_of(query: str) -> str | None:
    if not _PHONE_CHARS.search(query):
        return None
    digits = _NON_DIGITS.sub("", query)
    return digits if len(digits) >= 3 else None


def role_of(r: PersonSearchRow) -> PlayerRole:
    if r.get("offersCoaching") and r.get("offersHitting"):
        return "both"
    if r.get("offersCoaching"):
        return "coach"
    if r.get("offersHitting"):
        return "hitter"
    return "player"


async def phone_invite_allowed(db: Db, viewer_user_id: str, provider_id: str, target_user_id: str | None) -> bool:
    if not target_user_id:
        return True
    client = await db.query(players_repo.CLIENT_OF_PROVIDER_SQL, [provider_id, target_user_id])
    if client:
        return True
    rows = await db.query(players_repo.FIND_BY_PHONE_SQL, [target_user_id])
    row = rows[0] if rows else None
    if row is None or row["v"] == "everyone":
        return True
    if row["v"] == "none":
        return False
    conn = await db.query(PHONE_CONNECTED_SQL, [viewer_user_id, target_user_id])
    return bool(conn)
