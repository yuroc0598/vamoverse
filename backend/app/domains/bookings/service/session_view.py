from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db
from app.domains.accounts.service.players import list_family
from app.domains.bookings.repo import queries as queries_repo
from app.domains.bookings.service import prepaid as prepaid_svc
from app.domains.bookings.service import records
from app.domains.bookings.service.access import assert_can_see, family_eligibility
from app.domains.bookings.service.invite_texts import suggested_method
from app.domains.payments.service.payhow import pay_options_for
from app.domains.progress.service.progress import focus_view, session_focus
from app.domains.schedule.service.sessions import coach_busy_at, require_session
from app.shared.wording import BOOKING_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, FamilyPlayer
    from app.domains.bookings.types import FamilyMember, SessionDetails
    from app.domains.schedule.types import SessionView


def _family_member(player: FamilyPlayer, session: SessionView) -> FamilyMember:
    return {
        "id": player["id"],
        "userId": player["userId"],
        "guardianUserId": player["guardianUserId"],
        "displayName": player["displayName"],
        "birthDate": player["birthDate"],
        "birthYear": player["birthYear"],
        "gender": player["gender"],
        "utrSingles": player["utrSingles"],
        "utrDoubles": player["utrDoubles"],
        "ntrp": player["ntrp"],
        "wtn": player["wtn"],
        "utrProfileId": player["utrProfileId"],
        "tier": player["tier"],
        "upcomingCount": player["upcomingCount"],
        "settling": player["settling"],
        "photoUrl": player["photoUrl"],
        "ratings": player["ratings"],
        "needsRatingOrTier": player["needsRatingOrTier"],
        "eligibility": family_eligibility(session, player),
    }


async def session_view(db: Db, actor: Actor | None, session_id: str) -> SessionDetails:
    session = await require_session(db, session_id)
    mine = await db.query(queries_repo.SESSION_MINE, [session_id, actor.get("userId")]) if actor else []
    if not mine and (actor or {}).get("providerId") != session.get("providerId"):
        await assert_can_see(db, session, actor)
    pay_options = pay_options_for(**records.payable_kwargs(session))
    busy = await coach_busy_at(db, session.get("id", ""))
    return {
        "session": {**session, "payOptions": pay_options},
        "suggestedMethod": await suggested_method(
            db,
            [o.get("method") for o in pay_options],
            user_id=actor.get("userId", ""),
            provider_id=session.get("providerId", ""),
        )
        if actor
        else None,
        "family": [_family_member(p, session) for p in await list_family(db, actor)] if actor else [],
        "bookings": [{"id": r["id"], "playerId": r["playerId"], "status": r["status"]} for r in mine],
        "credits": await prepaid_svc.prepaid_balance(db, actor.get("userId", ""), session) if actor else 0,
        "isOwner": (actor or {}).get("providerId") == session.get("providerId"),
        "bookable": session.get("status") == "scheduled"
        and session.get("offeringStatus") == "active"
        and clock.ms(session["startsAt"]) > clock.ms(clock.business_now())
        and not busy,
        "busyText": text.fill(
            BOOKING_COPY["coachBusy"], coach=(text.split_words(text.trim(session.get("providerName", ""))) or [session.get("providerName", "")])[0]
        )
        if busy
        else None,
        "signedOutNote": None if actor else BOOKING_COPY["signedOutNote"],
        "focus": None if session.get("kind") == "hitting" else focus_view((await session_focus(db, [session.get("id", "")])).get(session.get("id", ""), [])),
    }
