from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.domains.accounts.family_schemas import Level
    from app.domains.accounts.inputs import LevelInput
    from app.domains.accounts.types import Actor, LevelPatch

from app.core.db import Db, update_row
from app.domains.accounts.repo import accounts as repo
from app.domains.accounts.service.players import LEVEL_SNAKE, get_player, resolve_level


async def save_own_level(t: Db, actor: Actor, plays_tennis: bool, level: LevelInput | Level | None) -> None:
    if plays_tennis:
        own = await get_player(t, actor["playerId"])
        assert own is not None
        patch: LevelPatch = {}
        if level is not None:
            for camel, snake in LEVEL_SNAKE.items():
                patch[camel] = getattr(level, snake)
        nxt = resolve_level(own, patch, {"junior": False, "required": True})
        await update_row(
            t,
            "players",
            own["id"],
            {
                "utr_singles": nxt["utrSingles"],
                "utr_doubles": nxt["utrDoubles"],
                "ntrp": nxt["ntrp"],
                "wtn": nxt["wtn"],
                "utr_profile_id": nxt["utrProfileId"],
                "tier": nxt["tier"],
            },
        )
    await t.query(repo.SAVE_PLAYS_TENNIS, [actor["userId"], plays_tennis])
