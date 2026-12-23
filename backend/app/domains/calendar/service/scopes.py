from app.core.db import Db, maybe_one
from app.domains.calendar.repo import scopes as repo
from app.domains.calendar.types import DayScope
from app.shared.wording import CALENDAR_LIST_COPY


async def plays_as_self(db: Db, user_id: str) -> bool:
    return await maybe_one(db, repo.PLAYS_AS_SELF, [user_id]) is not None


async def is_hitting_only(db: Db, provider_id: str) -> bool:
    return await maybe_one(db, repo.IS_HITTING_ONLY, [provider_id]) is not None


async def day_scopes(db: Db, user_id: str, provider_id: str) -> list[DayScope]:
    teach: DayScope = {"key": "teach", "label": CALENDAR_LIST_COPY["paidHitting"] if await is_hitting_only(db, provider_id) else CALENDAR_LIST_COPY["teach"]}
    scopes: list[DayScope] = [teach, *([{"key": "play", "label": CALENDAR_LIST_COPY["play"]}] if await plays_as_self(db, user_id) else [])]
    return [{"key": "all", "label": CALENDAR_LIST_COPY["all"]}, *scopes] if len(scopes) > 1 else []
