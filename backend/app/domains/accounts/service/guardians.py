from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.text import fill, split_words
from app.domains.accounts.repo import guardians as repo
from app.domains.accounts.service.first_join import tombstone_player_groups
from app.domains.accounts.service.players import (
    LEVEL_SNAKE,
    check_junior_birth,
    ensure_first_name_free,
    get_player,
    has_level,
    require_managed_player,
    resolve_level,
)
from app.domains.bookings.repo import blocks as blocks_repo
from app.domains.bookings.service.invites import decline_invite
from app.domains.bookings.service.join_updates import announce_join
from app.domains.bookings.service.lesson_requests import close_lesson_request_as_taken_back
from app.domains.bookings.service.requests import close_request_as_taken_back
from app.domains.payments.service.core import expire_checkouts
from app.domains.todo.service.todo_completion import finishing_todo
from app.shared.wording import KID_COPY

if TYPE_CHECKING:
    from app.domains.accounts.family_schemas import NewJunior, OnboardingKid
    from app.domains.accounts.inputs import AddJuniorInput
    from app.domains.accounts.types import Actor, ConsentRow, JuniorGuardian, LevelPatch, Player


async def insert_junior(t: Db, guardian: JuniorGuardian, data: AddJuniorInput | NewJunior | OnboardingKid, ip: str | None, field: str | None = None) -> str:
    display_name = data.display_name or data.name
    if not display_name:
        raise fail.bad_request("Give a name.", {"reason": "name_required", **({"field": f"{field}.displayName"} if field else {})})
    words = split_words(display_name)
    if len(words) == 1:
        parent_words = split_words(guardian["displayName"])
        if len(parent_words) > 1:
            display_name = f"{words[0]} {parent_words[-1]}"
    await ensure_first_name_free(t, guardian["userId"], display_name)
    has_date = bool(data.birth_date)
    has_year = data.birth_year is not None
    if has_date == has_year:
        raise fail.bad_request("Give either a birth date or a birth year.", {"reason": "birth_required", **({"field": f"{field}.birthDate"} if field else {})})
    check_junior_birth(data.birth_date, data.birth_year, f"{field}.birthDate" if field else None)
    level_patch: LevelPatch = {}
    if data.level is not None:
        for camel, snake in LEVEL_SNAKE.items():
            level_patch[camel] = getattr(data.level, snake)
    try:
        level = resolve_level(None, level_patch, {"junior": True, "required": False})
    except AppError as error:
        if field:
            raise fail.bad_request(error.message, {**(error.details or {}), "field": f"{field}.level"}) from error
        raise
    if not has_level(level):
        level["tier"] = "beginner"
    player_id = new_id("ply")
    await t.query(
        repo.INSERT_JUNIOR,
        [
            player_id,
            guardian["userId"],
            display_name,
            data.birth_date,
            data.birth_year,
            data.gender,
            level["utrSingles"],
            level["utrDoubles"],
            level["ntrp"],
            level["wtn"],
            level["utrProfileId"],
            level["tier"],
            data.interests or [],
        ],
    )
    await t.query(repo.INSERT_CONSENT, [new_id("csn"), player_id, guardian["userId"], guardian["displayName"], ip])
    return player_id


async def add_junior(db: Db, actor: Actor, data: AddJuniorInput | NewJunior, ip: str | None) -> Player:
    if not actor["adultConfirmed"]:
        raise fail.forbidden("Only adults can add juniors.")
    player_id: str = ""
    async with tx() as t:
        player_id = await insert_junior(t, actor, data, ip)
    player = await get_player(db, player_id)
    assert player is not None
    return player


async def remove_junior(db: Db, actor: Actor, player_id: str) -> None:
    if player_id == actor["playerId"]:
        raise fail.bad_request("You cannot remove your own profile.")
    player = await require_managed_player(db, actor, player_id)
    if not player["guardianUserId"]:
        raise fail.bad_request("You can only remove juniors you manage.")
    async with tx() as t:
        await t.query(repo.LOCK_PLAYER, [player_id])
        counts = await maybe_one(t, repo.REMOVE_BLOCKING, [player_id, clock.business_now()])
        assert counts is not None
        name = (split_words(player["displayName"]) or [""])[0]
        title = fill(KID_COPY["cantRemoveTitle"], name=name)
        if counts["n"] > 0:
            template = KID_COPY["hasUpcomingOne"] if counts["n"] == 1 else KID_COPY["hasUpcomingMany"]
            bookings = await t.query(repo.BLOCKING_BOOKING_IDS, [player_id, clock.business_now()])
            registrations = await t.query(repo.BLOCKING_REGISTRATION_IDS, [player_id, clock.business_now()])
            raise fail.conflict(
                fill(template, name=name, n=counts["n"]),
                {
                    "reason": "kid_has_upcoming",
                    "title": title,
                    "upcomingCount": counts["n"],
                    "bookingIds": [row["id"] for row in bookings],
                    "registrationIds": [row["id"] for row in registrations],
                },
            )
        if counts["settling"]:
            raise fail.conflict(KID_COPY["settling"], {"reason": "kid_payments_settling", "title": title})
        open_requests = await t.query(repo.OPEN_REQUEST_IDS, [player_id])
        for request in open_requests:
            await close_request_as_taken_back(t, request["id"])
            await announce_join(t, request["id"])
        lesson_requests = await t.query(blocks_repo.CHILD_OPEN_LESSON_REQUESTS, [player_id, ["requested", "waitlisted"]])
        for lesson_request in lesson_requests:
            request_id = lesson_request["id"]
            await finishing_todo("lesson.taken_back", actor, {"requestId": request_id}, lambda rid=request_id: close_lesson_request_as_taken_back(t, rid))
        invites = await t.query(repo.INVITED_BOOKINGS, [player_id])
        collected: list[str] = []
        for invite in invites:
            collected.extend((await decline_invite(t, invite["id"], True))["pages"])
        await t.query(repo.REMOVE_PLAYER, [player_id])
        await t.query(repo.DELETE_PHOTOS, [player_id])
        await tombstone_player_groups(t, player_id)
        await t.query(repo.DELETE_GROUP_MEMBERS, [player_id])
        pages = collected
    await expire_checkouts(pages)


async def get_consent(db: Db, player_id: str) -> ConsentRow | None:
    return await maybe_one(db, repo.CONSENT_OF, [player_id])


async def mark_guardian_verified(db: Db, guardian_user_id: str, payment_id: str) -> None:
    await db.query(repo.MARK_VERIFIED, [guardian_user_id, payment_id])


async def assert_junior_bookable(db: Db, player: Player) -> None:
    if not player["guardianUserId"]:
        return
    if not await get_consent(db, player["id"]):
        raise fail.forbidden("Guardian consent is missing for this junior.")
