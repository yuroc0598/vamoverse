from __future__ import annotations

from typing import Literal

from app.core.db import Db, maybe_one
from app.domains.accounts.repo import accounts as repo
from app.domains.accounts.service.players import has_level
from app.domains.coaches.service.setup import setup_flow

type SetupStep = Literal["roles", "about", "kids", "goals", "offerings"]


def _wants(setup_data: dict, *keys: str) -> bool:
    return any(bool(setup_data.get(k)) for k in keys)


async def setup_step(db: Db, user_id: str) -> SetupStep | None:
    state = await maybe_one(db, repo.SETUP_STATE_SQL, [user_id])
    if state is None:
        return None
    data = state["setupData"] or {}
    plays = state["playsTennis"] if state["playsTennis"] is not None else True
    if not _wants(data, "playsTennis", "booksForKids", "offersCoaching", "offersHitting") and not state["juniors"]:
        return "roles"
    ratings = await maybe_one(db, repo.OWN_RATINGS_SQL, [user_id])
    leveled = bool(ratings and has_level(ratings))
    if not state["displayName"] or state["displayName"] == "Player" or not state["adult"] or (plays and not leveled):
        return "about"
    if data.get("booksForKids") and not state["juniors"]:
        return "kids"
    if plays and not (state["goals"] or []):
        return "goals"
    if (_wants(data, "offersCoaching", "offersHitting") or state["providerId"]) and not await _offerings_done(db, state["providerId"]):
        return "offerings"
    return None


async def _offerings_done(db: Db, provider_id: str | None) -> bool:
    if not provider_id:
        return False
    steps = {s["key"]: s["done"] for s in (await setup_flow(db, provider_id))["steps"]}
    return bool(steps.get("offer") and steps.get("hours") and steps.get("pay"))


async def maybe_close_setup(db: Db, user_id: str) -> None:
    state = await maybe_one(db, repo.SETUP_OPEN_OF, [user_id])
    if state and state["setup_open"] and await setup_step(db, user_id) is None:
        await db.query(repo.CLOSE_SETUP, [user_id])


async def maybe_close_provider_setup(db: Db, provider_id: str) -> None:
    owner = await maybe_one(db, repo.PROVIDER_USER_OF, [provider_id])
    if owner is not None:
        await maybe_close_setup(db, owner["user_id"])
