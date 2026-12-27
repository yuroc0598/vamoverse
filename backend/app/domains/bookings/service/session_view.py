from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db
from app.domains.accounts.service.players import list_family
from app.domains.accounts.service.visibility import class_place, readable_lines
from app.domains.bookings.repo import queries as queries_repo
from app.domains.bookings.service import prepaid as prepaid_svc
from app.domains.bookings.service import records
from app.domains.bookings.service import sent as sent_svc
from app.domains.bookings.service.access import assert_can_see, family_eligibility
from app.domains.bookings.service.invite_texts import suggested_method
from app.domains.find.service.cards import invited_entry
from app.domains.payments.service.direct import pay_note
from app.domains.payments.service.payhow import pay_options_for
from app.domains.progress.service.progress import focus_view, session_focus
from app.domains.schedule.service.sessions import coach_busy_at, require_session
from app.shared.wording import BOOKING_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, FamilyPlayer
    from app.domains.bookings.types import FamilyMember, SessionDetails
    from app.domains.payments.types import HowToPay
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
    family = await list_family(db, actor) if actor else []
    involved = (actor or {}).get("providerId") == session.get("providerId") or bool(mine)
    lines = None if involved else await readable_lines(db, actor.get("userId") if actor else "", session.get("providerUserId", ""))
    present_invited = [
        invited_entry(r["playerId"], r["playerName"], r["id"], r["offerExpiresAt"], session["startsAt"], session["timezone"])
        for r in mine
        if r["status"] == "invited"
    ]
    return {
        "session": {
            **session,
            "payOptions": pay_options,
            "locationName": class_place(lines, session.get("locationName")),
            "locationAddress": class_place(lines, session.get("locationAddress")),
        },
        "suggestedMethod": await suggested_method(
            db,
            [o.get("method") for o in pay_options],
            user_id=actor.get("userId", ""),
            provider_id=session.get("providerId", ""),
        )
        if actor
        else None,
        "family": [_family_member(p, session) for p in family],
        "bookings": [{"id": r["id"], "playerId": r["playerId"], "status": r["status"], "pendingPayment": r["pendingPayment"]} for r in mine],
        "credits": await prepaid_svc.prepaid_balance(db, actor.get("userId", ""), session) if actor else 0,
        "isOwner": (actor or {}).get("providerId") == session.get("providerId"),
        "bookable": session.get("status") == "scheduled"
        and session.get("offeringStatus") == "active"
        and clock.ms(session["startsAt"]) > clock.ms(clock.business_now())
        and not busy,
        "invited": bool(present_invited),
        "invitedPlayers": present_invited,
        "busyText": text.fill(
            BOOKING_COPY["coachBusy"], coach=(text.split_words(text.trim(session.get("providerName", ""))) or [session.get("providerName", "")])[0]
        )
        if busy
        else None,
        "signedOutNote": None if actor else BOOKING_COPY["signedOutNote"],
        "focus": None if session.get("kind") == "hitting" else focus_view((await session_focus(db, [session.get("id", "")])).get(session.get("id", ""), [])),
        "howToPay": await _read_how_to_pay(db, actor, session, family, [r["status"] for r in mine]),
    }


async def _read_how_to_pay(db: Db, actor: Actor | None, session: SessionView, family: list[FamilyPlayer], mine: list[str]) -> HowToPay | None:
    if not await sent_svc.may_see_payee(db, actor, session.get("providerId", ""), session.get("providerUserId", "")):
        return None
    assert actor is not None
    if not await sent_svc.can_book_now(db, session, family, mine):
        return None
    return await sent_svc.prebooking_how_to_pay(
        db,
        session.get("providerId", ""),
        session.get("methods", []),
        session.get("priceCents", 0),
        pay_note(session.get("title", ""), session.get("startsAt"), session.get("timezone", ""), actor.get("displayName", "")),
    )
