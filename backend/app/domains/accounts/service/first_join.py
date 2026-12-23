from datetime import datetime

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.accounts.repo import first_join as repo

FIRST_JOIN_MIGRATION = "0070_chat_first_join.sql"

_ENTITLED_BEFORE = frozenset(["confirmed", "attended"])


async def _decide(db: Db, user_id: str, provider_id: str, kind: str, source_id: str, child: bool) -> None:
    coach = await maybe_one(db, repo.COACH_OF, [provider_id])
    if coach is None:
        return
    first, second = (coach["userId"], user_id) if coach["userId"] < user_id else (user_id, coach["userId"])
    locked = await maybe_one(db, repo.TRY_LOCK, [f"connection-block:{first}", second])
    if not locked or not locked["ok"]:
        return
    if await maybe_one(db, repo.BLOCKED, [provider_id, user_id]):
        return
    show = False
    if not child:
        preference = await maybe_one(db, repo.PREFERENCE, [user_id])
        show = bool(preference and preference["on"] and preference["adult"])
    await db.query(repo.INSERT_JOIN, [user_id, kind, source_id, show])


async def record_booking_first_join(db: Db, booking_id: str, from_: str | None, now: datetime | None = None) -> None:
    if from_ is not None and from_ in _ENTITLED_BEFORE:
        return
    row = await maybe_one(db, repo.BOOKING_CANDIDATE, [booking_id, now if now is not None else clock.business_now()])
    if row:
        await _decide(db, row["userId"], row["providerId"], "offering", row["offeringId"], row["child"])


async def record_registration_first_join(db: Db, registration_id: str, from_: str | None, now: datetime | None = None) -> None:
    if from_ is not None and from_ in _ENTITLED_BEFORE:
        return
    row = await maybe_one(db, repo.REGISTRATION_CANDIDATE, [registration_id, now if now is not None else clock.business_now()])
    if row:
        await _decide(db, row["userId"], row["providerId"], "event", row["eventId"], row["child"])


async def record_group_first_join(db: Db, group_id: str, player_ids: list[str]) -> None:
    if not player_ids:
        return
    epoch = await maybe_one(db, repo.EPOCH, [FIRST_JOIN_MIGRATION])
    if epoch is None:
        return
    rows = await db.query(repo.GROUP_CANDIDATES, [group_id, player_ids, epoch["at"]])
    for row in rows:
        await _decide(db, row["userId"], row["providerId"], "group", group_id, row["child"])


async def tombstone_group_removal(db: Db, group_id: str, player_ids: list[str]) -> None:
    if not player_ids:
        return
    await db.query(repo.LOCK_GROUP_MEMBERS, [group_id, player_ids])
    await db.query(repo.TOMBSTONE_GROUP, [group_id, player_ids])


async def tombstone_player_groups(db: Db, player_id: str) -> None:
    await db.query(repo.LOCK_PLAYER_GROUPS, [player_id])
    await db.query(repo.TOMBSTONE_PLAYER, [player_id])
