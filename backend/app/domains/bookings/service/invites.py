from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.bookings.repo import invites as repo
from app.domains.bookings.repo import records as booking_repo
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.blocks import close_invite_request
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.records import INVITE_REMINDER_BEFORE_MS, as_dt, get_booking, lock_booking, notify_provider, when
from app.domains.bookings.service.series_span import paying_text, span_text
from app.domains.bookings.service.settling import cancel_pending_checkouts
from app.domains.notifications.service.outbox import enqueue
from app.domains.schedule.service.sessions import require_session
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import BOOKING_COPY, INVITE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, ConfirmedLeft, DeclineInvite, NoticeTexts
    from app.domains.schedule.types import SessionView


async def remind_unconfirmed_invites(db: Db, now: datetime | None = None) -> int:
    if now is None:
        now = clock.business_now()
    due = await db.query(repo.REMIND_DUE, [now, INVITE_REMINDER_BEFORE_MS])
    for b in due:
        date = format_date_time(b["startsAt"], b["timezone"], {"hour": None, "minute": None})
        await enqueue(
            db,
            {
                "userId": b["bookedByUserId"],
                "kind": "booking.confirm_reminder",
                "title": f"Confirm {b['title']} on {date}",
                "body": f"Confirm {b['title']} on {date} or the spot will be released {format_date_time(b['offerExpiresAt'], b['timezone'])}.",
                "link": booking_path(b["id"]),
                "dedupeKey": f"invite.reminder:{b['id']}",
            },
        )
    return len(due)


async def confirmed_notice(t: Db, booking: Booking, session: SessionView) -> NoticeTexts:
    fresh = await get_booking(t, booking["id"])
    assert fresh is not None
    paying = paying_text(dict(fresh), rule_from(fresh, session)["cancelWindowHours"])
    left: ConfirmedLeft = {"n": 0, "payer": ""}
    if booking["offeringId"] and booking["playerId"]:
        found = await maybe_one(t, repo.CONFIRMED_LEFT, [booking["offeringId"], booking["playerId"], booking["bookedByUserId"], clock.business_now()])
        if found:
            left = found
    waiting = text.fill(INVITE_COPY["moreWaiting"], n=str(left["n"]))
    waiting = text.fill(waiting, are="is" if left["n"] == 1 else "are")
    more = f" {text.fill(waiting, payer=first_name(left['payer']))}" if left["n"] else ""
    return {
        "title": text.fill(INVITE_COPY["confirmedOne"], name=booking["playerName"]),
        "body": f"{session['title']}, {when(session)}{f' · {paying}' if paying else ''}.{more}",
    }


async def _invite_done_text(t: Db, booking: Booking) -> str:
    rows = await t.query(repo.INVITE_DONE, [booking["id"], booking["offeringId"], booking["playerId"], clock.business_now()])
    if not rows:
        return BOOKING_COPY["inviteDone"]
    tz = rows[0]["timezone"]
    if len(rows) == 1:
        return text.fill(BOOKING_COPY["inviteDoneSpan"], span=format_date_time(rows[0]["startsAt"], tz, {"hour": None, "minute": None}))
    span = span_text(rows, tz)
    return text.fill(BOOKING_COPY["inviteDoneSpan"], span=f"{span['days']}, {span['range']}")


async def mark_invite_notices_done(t: Db, booking: Booking) -> None:
    done = await _invite_done_text(t, booking)
    await t.query(repo.NOTICES_DONE_SINGLE, [booking["bookedByUserId"], f"/b/{booking['id']}?%", done])
    if not booking["offeringId"] or not booking["playerId"]:
        return
    left = await maybe_one(t, repo.INVITE_LEFT, [booking["offeringId"], booking["playerId"], booking["id"], clock.business_now()])
    if not left:
        await t.query(repo.NOTICES_DONE_SERIES, [booking["bookedByUserId"], f"series:{booking['offeringId']}:%", done])


async def refuse_dead_invite(t: Db, booking: Booking, session: SessionView) -> None:
    facts = await maybe_one(t, repo.INVITE_END_FACTS, [booking["id"]])
    withdrawn = bool(facts and facts["withdrawn"])
    if booking["status"] == "cancelled" and withdrawn:
        raise fail.conflict(
            text.fill(INVITE_COPY["cancelledInvite"], coach=first_name(session["providerName"])),
            {"reason": "invite_cancelled", "bookingId": booking["id"]},
        )
    if booking["status"] == "expired" and facts and facts["endReason"] == "block":
        raise fail.conflict("This invite was already answered.")
    if booking["status"] == "expired" or (
        booking["status"] == "invited"
        and booking["offerExpiresAt"] is not None
        and clock.ms(as_dt(booking["offerExpiresAt"])) <= clock.ms(clock.business_now())
    ):
        raise fail.conflict(INVITE_COPY["expiredInvite"], {"reason": "offer_expired", "bookingId": booking["id"]})
    raise fail.conflict("This invite was already answered.")


async def decline_invite(t: Db, booking_id: str, quiet: bool = False) -> DeclineInvite:
    locked = await lock_booking(t, booking_id)
    session: SessionView = locked["session"]
    booking: Booking = locked["booking"]
    if booking["status"] != "invited":
        await refuse_dead_invite(t, booking, session)
    pages = await cancel_pending_checkouts(t, booking["id"])
    await t.query(repo.DECLINE_UPDATE, [booking["id"]])
    await close_invite_request(t, booking["id"], "ended")
    if not quiet:
        await notify_provider(t, session, "booking.declined", f"{booking['playerName']} can’t make it", f"{session['title']}, {when(session)}.")
    await promote_waitlist(t, session)
    updated = await get_booking(t, booking["id"])
    assert updated is not None
    return {"booking": updated, "pages": pages}


async def decline_invite_series(t: Db, booking_id: str) -> DeclineInvite:
    booking = await get_booking(t, booking_id)
    assert booking is not None
    await t.query(booking_repo.LOCK_PROVIDER, [booking["providerId"]])
    ids = [r["id"] for r in await t.query(repo.SERIES_IDS, [booking["offeringId"], booking["playerId"], clock.business_now()])]
    if booking_id not in ids:
        await refuse_dead_invite(t, booking, await require_session(t, booking["sessionId"]))
    if len(ids) == 1:
        return await decline_invite(t, booking_id)
    pages: list[str] = []
    for invite_id in ids:
        pages.extend((await decline_invite(t, invite_id, True))["pages"])
    first = await get_booking(t, ids[0])
    assert first is not None
    session = await require_session(t, first["sessionId"])
    await notify_provider(
        t,
        session,
        "booking.declined",
        text.fill(INVITE_COPY["declinedAll"], name=booking["playerName"], n=str(len(ids))),
        f"{session['title']}, from {when(session)}.",
    )
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return {"booking": updated, "pages": pages}
