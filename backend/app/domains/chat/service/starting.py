from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.text import fill
from app.domains.bookings.service.request_chat import start_for_booking
from app.domains.chat.repo import start as start_repo
from app.domains.chat.repo import starting as repo
from app.domains.chat.service.class_mode import ensure_series_chat
from app.domains.chat.service.members import removed
from app.domains.chat.service.sending import send_blocker
from app.domains.chat.service.threads import (
    chat_with_family,
    event_thread,
    family_user_of,
    group_thread,
    is_repeating_offering,
    load_convo,
    offering_thread,
    one_to_one_thread,
    session_thread,
    standing,
    start_for_registration,
)
from app.domains.students.service.blocks import either_blocked, is_blocked
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.schemas import StartThread
    from app.domains.chat.types import StartResult


async def start_with_client(db: Db, actor: Actor, player_id: str) -> str:
    row: Any = await maybe_one(db, repo.CLIENT_STATUS, [actor["providerId"], player_id])
    if not row:
        raise fail.not_found("Student")
    provider_id = actor["providerId"]
    assert provider_id is not None
    thread_id = await chat_with_family(db, provider_id, await family_user_of(db, player_id))
    if row["status"] != "active":
        created = await load_convo(db, thread_id)
        assert created is not None
        blocker = await send_blocker(db, actor, created)
        if blocker:
            raise fail.forbidden(blocker)
    return thread_id


async def provider_start_refusal(db: Db, actor: Actor, provider_id: str) -> Any:
    provider: Any = await maybe_one(db, repo.PROVIDER_PROFILE, [provider_id])
    if not provider:
        return fail.not_found("Coach")
    if provider["userId"] == actor["userId"]:
        return fail.bad_request(MESSAGE_COPY["ownPage"])
    if await is_blocked(db, provider_id, actor["userId"]):
        return fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})
    if await either_blocked(db, actor["userId"], provider["userId"]):
        return fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})
    s = await standing(db, provider_id, actor["userId"])
    if removed(s):
        return fail.forbidden(fill(MESSAGE_COPY["removedStudent"], coach=provider["name"]))
    return None


async def start_with_provider(db: Db, actor: Actor, provider_id: str) -> str:
    refusal = await provider_start_refusal(db, actor, provider_id)
    if refusal:
        raise refusal
    return await chat_with_family(db, provider_id, actor["userId"])


async def start_with_user(db: Db, actor: Actor, user_id: str) -> str:
    if user_id == actor["userId"]:
        raise fail.bad_request(MESSAGE_COPY["ownPage"])
    target: Any = await maybe_one(db, repo.ONBOARDED_USER, [user_id])
    if not target:
        raise fail.not_found("Person")
    if await either_blocked(db, actor["userId"], user_id):
        raise fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})
    if target["providerId"] and not actor["providerId"]:
        return await start_with_provider(db, actor, target["providerId"])
    return await one_to_one_thread(db, actor["userId"], user_id)


async def start_offering_thread(db: Db, actor: Actor, offering_id: str) -> str:
    if actor["providerId"]:
        try:
            return await offering_thread(db, actor["providerId"], offering_id)
        except Exception as e:
            if not isinstance(e, AppError) or e.code != "not_found":
                raise
            if await is_repeating_offering(db, offering_id):
                own = await maybe_one(db, repo.OFFERING_OWN_ONE, [offering_id, actor["providerId"]])
                if own:
                    return await ensure_series_chat(
                        db, {"id": offering_id, "providerId": actor["providerId"], "title": own["title"], "audience": own["audience"]}
                    )
                raise
            found = await db.query(
                repo.FALLBACK_BOOKING,
                [offering_id, actor["providerId"]],
            )
            if not found:
                raise
            return await start_with_client(db, {**actor, "providerId": actor["providerId"]}, found[0]["playerId"])
    found = await db.query(
        repo.OFFERING_CANDIDATE_SQL,
        [offering_id, actor["userId"], clock.business_now()],
    )
    row = found[0] if found else None
    if not row:
        raise fail.not_found("Group")
    if await either_blocked(db, row["coachUserId"], actor["userId"]):
        raise fail.not_found("Group")
    if row["repeating"]:
        return await ensure_series_chat(db, {"id": offering_id, "providerId": row["providerId"], "title": row["title"], "audience": row["audience"]})
    return await offering_thread(db, row["providerId"], offering_id)


async def start_session_thread(db: Db, actor: Actor, session_id: str) -> str:
    found = await db.query(
        repo.SESSION_CANDIDATE,
        [session_id],
    )
    s = found[0] if found else None
    if not s:
        raise fail.not_found("Session")
    if s["kind"] not in ("group", "semi_private") or not s["repeating"]:
        return await start_offering_thread(db, actor, s["offeringId"])
    member = actor["providerId"] == s["providerId"] or bool(
        await maybe_one(
            db,
            repo.MEMBER_CHECK_SQL,
            [session_id, actor["userId"], clock.business_now()],
        )
    )
    if not member:
        raise fail.not_found("Session")
    if s["chatMode"] == "one":
        return await ensure_series_chat(db, {"id": s["offeringId"], "providerId": s["providerId"], "title": s["title"], "audience": s["audience"]})
    async with tx() as t:
        return await session_thread(
            t,
            {
                "id": session_id,
                "offeringId": s["offeringId"],
                "providerId": s["providerId"],
                "title": s["title"],
                "audience": s["audience"],
                "startsAt": s["startsAt"],
                "timezone": s["timezone"],
            },
        )


async def start_thread(db: Db, actor: Actor, target: StartThread) -> StartResult:
    if "booking_id" in target.model_fields_set:
        assert target.booking_id is not None
        return {"threadId": await start_for_booking(actor, target.booking_id)}
    if target.user_id:
        return {"threadId": await start_with_user(db, actor, target.user_id)}
    if target.provider_id:
        return {"threadId": await start_with_provider(db, actor, target.provider_id)}
    if target.registration_id:
        return {"threadId": await start_for_registration(db, actor, target.registration_id)}
    if target.event_id:
        host = await start_repo.event_host(db, target.event_id, actor["userId"])
        if not host:
            raise fail.not_found("Event")
        return {"threadId": await event_thread(db, target.event_id)}
    if target.offering_id:
        return {"threadId": await start_offering_thread(db, actor, target.offering_id)}
    if target.session_id:
        return {"threadId": await start_session_thread(db, actor, target.session_id)}
    if not actor["providerId"]:
        raise fail.forbidden()
    if target.player_id:
        return {"threadId": await start_with_client(db, actor, target.player_id)}
    if target.group_id:
        provider_id = actor["providerId"]
        assert provider_id is not None
        return {"threadId": await group_thread(db, provider_id, target.group_id)}
    raise fail.bad_request("Choose who to message.")
