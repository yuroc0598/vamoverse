from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal, cast
from urllib.parse import urlsplit

from app.core import clock
from app.core import text as jstext
from app.core.db import Db, maybe_one
from app.core.errors import fail, is_unique_violation
from app.core.ids import new_id
from app.core.ratelimit import consume
from app.core.text import fill, split_words
from app.domains.accounts.copy import SHARE_COPY
from app.domains.accounts.service.codes import within_invite_text_budget
from app.domains.accounts.service.players import get_player
from app.domains.app_info.flags import report_v3_enabled
from app.domains.bookings.service.placing import place_booking
from app.domains.bookings.service.records import lock_session, one_on_one_clash, seat_genders
from app.domains.bookings.types import SeatAsk
from app.domains.notifications.service.outbox import enqueue
from app.domains.schedule.repo import phone_invites as repo
from app.domains.schedule.service.offerings import get_offering
from app.domains.schedule.service.series_notice import clock_text, days_text, lessons_noun, notify_series, series_from
from app.domains.students.service.blocks import either_blocked, is_blocked, provider_user_id
from app.domains.students.service.importing import invite_url
from app.shared import format as fmt
from app.shared.wording import BOOKING_COPY, PHONE_INVITE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.schedule.types import Offering, PlacedInvite, SessionView

TEXTS_PER_NUMBER_PER_DAY = 3
TEXTS_PER_COACH_PER_DAY = 10
TEXT_COOLDOWN_DAYS = 30
DAY = 86_400


def _plain_words(text: str, words: int, max: int) -> str:
    kept: list[str] = []
    for word in split_words(text):
        if not word or not all(c.isalpha() or c in "'\u2019-" for c in word):
            break
        kept.append(word)
        if len(kept) == words:
            break
    return jstext.trim(jstext.cut(" ".join(kept), 0, max))


async def invite_to_lessons(t: Db, offering: Offering, player: Player, ids: list[str], one_time: bool, allow_overlap: bool = False) -> PlacedInvite | None:
    first: PlacedInvite | None = None
    by = cast(str, player["userId"] if player["userId"] is not None else player["guardianUserId"])
    for id in ids:
        placed = await place_booking(
            t,
            ask=SeatAsk(
                session=await lock_session(t, id), player=player, booked_by_user_id=by, by_provider=True, quiet=not one_time, allow_overlap=allow_overlap
            ),
            use_credit=True,
        )
        if first is None:
            first = {"id": placed["booking"]["id"], "status": placed["booking"]["status"]}
    if not one_time and ids:
        session = await lock_session(t, ids[0])
        from_ = await series_from(t, ids, offering["timezone"])
        often = f"every-{offering['repeatEveryWeeks']}-weeks" if offering["repeatEveryWeeks"] > 1 else "weekly"
        days = f" on {days_text(offering['repeatWeekdays'], True)}" if offering["repeatWeekdays"] else ""
        price_each = fmt.format_money(offering["priceCents"]) + " each. " if offering["priceCents"] > 0 else ""
        await notify_series(
            t,
            ids,
            "booking.invited",
            lambda who: _invite_title(who, session, often, offering, days, from_),
            price_each + fill(BOOKING_COPY["confirmAll"], n=len(ids)) + ".",
            f"{offering['id']}:created",
        )
    return first


def _invite_title(who: dict[str, Any], session: SessionView, often: str, offering: Offering, days: str, from_: str | None) -> str:
    name = "you" if who["you"] else who["name"]
    at = clock_text(offering["startTime"])
    tail = f", from {from_}" if from_ else ""
    return f"{session['providerName']} added {name} to {often} {lessons_noun(offering['kind'])}{days} at {at}{tail}."


async def refuse_own_number(db: Db, user_id: str, phone: str) -> None:
    if await maybe_one(db, repo.OWN_NUMBER_SQL, [user_id, phone]):
        raise fail.conflict(SHARE_COPY["ownNumber"], {"reason": "cannot_text_self"})


async def player_with_phone(db: Db, phone: str) -> Player | None:
    row = await maybe_one(db, repo.PLAYER_BY_PHONE_SQL, [phone])
    return await get_player(db, row["id"]) if row else None


async def hold_for_phone(t: Db, provider_id: str, offering_id: str, phone: str, name: str, delivered: bool, session_id: str | None = None) -> dict[str, Any]:
    existing = await maybe_one(t, repo.PENDING_INVITE_SQL, [provider_id, phone])
    invite_id = existing["id"] if existing else new_id("inv")
    if session_id is not None:
        prior = await maybe_one(t, repo.PRIOR_SESSION_PHONE_SQL, [session_id])
        if prior:
            if prior["id"] == invite_id:
                return {"inviteId": invite_id, "fresh": False}
            raise fail.conflict("You already invited someone by phone to this session.", {"reason": "phone_already_invited"})
        if not existing:
            await t.query(repo.INSERT_CLIENT_INVITE_SQL, [invite_id, provider_id, name, phone])
        try:
            await t.query(repo.INSERT_SESSION_PHONE_INVITE_SQL, [session_id, invite_id, delivered])
        except Exception as e:
            if is_unique_violation(e, "session_phone_invites_pkey"):
                raise fail.conflict("You already invited someone by phone to this session.", {"reason": "phone_already_invited"}) from e
            raise
        return {"inviteId": invite_id, "fresh": True}
    prior = await maybe_one(t, repo.PRIOR_PHONE_SQL, [offering_id])
    if prior:
        if prior["id"] == invite_id:
            return {"inviteId": invite_id, "fresh": False}
        raise fail.conflict("You already invited someone by phone to this session.", {"reason": "phone_already_invited"})
    if not existing:
        await t.query(repo.INSERT_CLIENT_INVITE_SQL, [invite_id, provider_id, name, phone])
    try:
        await t.query(repo.INSERT_PHONE_INVITE_SQL, [offering_id, invite_id, delivered])
    except Exception as e:
        if is_unique_violation(e, "offering_phone_invites_pkey"):
            raise fail.conflict("You already invited someone by phone to this session.", {"reason": "phone_already_invited"}) from e
        raise
    return {"inviteId": invite_id, "fresh": True}


async def text_invite(
    db: Db, invite_id: str, account_user_id: str | None, kind: Literal["lesson", "join", "event"] = "lesson", send: bool = True
) -> dict[str, Any]:
    done = {"capped": False}
    invite = await maybe_one(db, repo.TEXT_INVITE_SQL, [invite_id])
    if not invite:
        return done
    if not await consume(db, f"invite-text:coach:{invite['providerId']}", TEXTS_PER_COACH_PER_DAY, DAY):
        return {"capped": True}
    last_texted = invite["lastTexted"]
    if not send or (last_texted is not None and (clock.now() - last_texted).total_seconds() < TEXT_COOLDOWN_DAYS * DAY):
        return done
    if not await consume(db, f"invite-text:number:{invite['phone']}", TEXTS_PER_NUMBER_PER_DAY, DAY):
        return done
    if account_user_id is None and not await within_invite_text_budget(db):
        return done
    claimed = await db.query(repo.CLAIM_TEXT_SQL, [invite["providerId"], invite["phone"], TEXT_COOLDOWN_DAYS])
    if not claimed:
        return done
    link = invite_url(invite["slug"], invite["code"])
    if account_user_id:
        join = kind == "join"
        parts = urlsplit(link)
        path = parts.path + (f"?{parts.query}" if parts.query else "")
        if kind == "event":
            title = fill(PHONE_INVITE_COPY["eventNoticeTitle"], coach=invite["coach"])
            body = PHONE_INVITE_COPY["eventNoticeBody"]
        elif join:
            title = fill(PHONE_INVITE_COPY["joinNoticeTitle"], coach=invite["coach"])
            body = PHONE_INVITE_COPY["joinNoticeBody"]
        else:
            title = fill(PHONE_INVITE_COPY["noticeTitle"], coach=invite["coach"])
            body = PHONE_INVITE_COPY["noticeBody"]
        await enqueue(
            db,
            {
                "userId": account_user_id,
                "kind": "invite.connect",
                "title": title,
                "body": body,
                "link": path,
                "dedupeKey": f"phone-invite:{invite['providerId']}:{account_user_id}:{clock.ms(clock.now())}",
            },
        )
        return done
    first = _plain_words(invite["name"], 1, 20)
    if kind == "join":
        template = PHONE_INVITE_COPY["joinText"]
    elif kind == "event":
        template = PHONE_INVITE_COPY["eventText"]
    else:
        template = PHONE_INVITE_COPY["text"]
    body = fill(
        template,
        hi=fill(PHONE_INVITE_COPY["hi"], first=first) if first else PHONE_INVITE_COPY["hiNoName"],
        coach=_plain_words(invite["coach"], 4, 40) or PHONE_INVITE_COPY["yourCoach"],
        link=link,
    )
    await db.query(repo.QUEUE_TEXT_SQL, [invite["providerId"], invite["phone"], body, invite["lastTexted"]])
    return done


async def _still_possible(t: Db, ids: list[str], overlap_agreed: bool) -> list[str]:
    kept: list[str] = []
    for id in ids:
        session = await lock_session(t, id)
        full = len(await seat_genders(t, id)) >= session["capacity"]
        if not full and (overlap_agreed or not await one_on_one_clash(t, session)):
            kept.append(id)
    return kept


async def deliver_waiting_lessons(t: Db, provider_id: str, user_id: str, invite_ids: list[str]) -> int:
    if not invite_ids:
        return 0
    waiting = await t.query(repo.DELIVER_WAITING_SQL, [invite_ids, provider_id, user_id])
    session_waiting = await t.query(repo.DELIVER_SESSION_WAITING_SQL, [invite_ids, provider_id, user_id, clock.business_now()])
    self = await maybe_one(t, repo.SELF_PLAYER_SQL, [user_id])
    player = await get_player(t, self["id"]) if self else None
    if (not waiting and not session_waiting) or not player or await is_blocked(t, provider_id, user_id):
        return 0
    if report_v3_enabled() and await either_blocked(t, await provider_user_id(t, provider_id), user_id):
        return 0
    delivered = 0
    for w in waiting:
        offering = await get_offering(t, w["offeringId"])
        if not offering or offering["status"] != "active":
            continue
        dates = [r["id"] for r in await t.query(repo.OFFERING_SESSION_IDS_SQL, [w["offeringId"], clock.business_now()])]
        ids = await _still_possible(t, dates, overlap_agreed=True)
        if not ids:
            continue
        await invite_to_lessons(t, offering, player, ids, not (offering["repeatWeekdays"] or []) and offering["slotsPerDay"] == 1, True)
        delivered += 1
    for w in session_waiting:
        offering = await get_offering(t, w["offeringId"])
        if not offering or offering["status"] != "active" or not await _still_possible(t, [w["sessionId"]], overlap_agreed=False):
            continue
        await invite_to_lessons(t, offering, player, [w["sessionId"]], True)
        delivered += 1
    return delivered
