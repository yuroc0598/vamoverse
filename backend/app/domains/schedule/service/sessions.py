from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal, cast

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.core.text import fill
from app.domains.bookings.service import session_cancel as session_cancel_svc
from app.domains.bookings.service.confirm_texts import cancel_confirm_text, rain_out_confirm_text
from app.domains.payments.service import session_totals
from app.domains.progress.service.progress import focus_view, session_focus
from app.domains.schedule.repo import session_edit as edit_repo
from app.domains.schedule.repo import sessions as repo
from app.domains.schedule.service import series_status
from app.domains.schedule.service.series_status import invite_text, session_invitees, session_who, with_started
from app.domains.schedule.types import ManagedSession
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.names import first_name
from app.shared.wording import ERROR_REASONS, ROSTER_STATUS_LABELS, SERIES_GAP_COPY, SESSION_STATUS_COPY

if TYPE_CHECKING:
    from app.core.bodies import PastMonth
    from app.domains.schedule.types import (
        EditableFocus,
        MineChild,
        MySessionState,
        OfferedSession,
        OfferingSession,
        PublicSession,
        SessionActions,
        SessionView,
    )

STATE_RANK: dict[str, int] = {"booked": 0, "invited": 1, "waitlisted": 2, "requested": 3}


async def get_session(db: Db, session_id: str) -> SessionView | None:
    found = await maybe_one(db, f"{repo.SESSION_SELECT} WHERE s.id = $1", [session_id])
    return with_started(found) if found else None


async def require_session(db: Db, session_id: str) -> SessionView:
    session = await get_session(db, session_id)
    if not session:
        raise fail.not_found("Session")
    return session


async def require_own_session(db: Db, provider_id: str, session_id: str) -> SessionView:
    session = await get_session(db, session_id)
    if not session or session["providerId"] != provider_id:
        raise fail.not_found("Session")
    return session


async def list_provider_sessions(db: Db, provider_id: str, from_: datetime, to: datetime) -> list[SessionView]:
    return [with_started(row) for row in await db.query(f"{repo.SESSION_SELECT} {repo.PROVIDER_RANGE_SQL}", [provider_id, from_, to])]


async def list_coach_sessions(db: Db, provider_id: str, from_: str | None, to: str | None, days: int = 14, offset_days: int = 0) -> list[SessionView]:
    if from_ and to:
        row = await maybe_one(db, repo.PROVIDER_TZ, [provider_id])
        zone = row["tz"] if row and row["tz"] and ttime.is_valid_time_zone(str(row["tz"])) else "UTC"
        start, end = ttime.range_bounds(from_, to, zone)
    else:
        if not 1 <= days <= 62 or not -62 <= offset_days <= 365:
            raise AppError("invalid_input", ERROR_REASONS["invalid_input"])
        start = clock.business_now() + timedelta(days=offset_days, hours=-2)
        end = start + timedelta(days=days)
    if not timedelta(0) < end - start <= timedelta(days=62):
        raise AppError("invalid_input", "Range must be 1–62 days")
    return await list_provider_sessions(db, provider_id, start, end)


async def list_offering_sessions(db: Db, offering_id: str) -> list[OfferingSession]:
    rows: list[SessionView] = await db.query(f"{repo.SESSION_SELECT} {repo.OFFERING_OPEN_SQL}", [offering_id, clock.business_now()])
    who = await session_who(db, [r["id"] for r in rows])
    out: list[OfferingSession] = [{**r, "whoText": who.get(r["id"]), "statusLabel": _session_status_label(r)} for r in rows]
    return out


def _session_status_label(s: SessionView) -> str | None:
    if s["status"] == "cancelled":
        return SESSION_STATUS_COPY["cancelled"]
    if s["offeringStatus"] != "active":
        return SERIES_GAP_COPY["stoppedSeats"]
    confirmed = s["seatsTaken"] - s["invitedCount"]
    if s["invitedCount"] and not confirmed:
        return ROSTER_STATUS_LABELS["invited"]["label"]
    return ROSTER_STATUS_LABELS["confirmed"]["label"] if confirmed else None


async def coach_busy_at(db: Db, session_id: str) -> bool:
    return await maybe_one(db, f"{repo.COACH_BUSY_SQL}{repo.COACH_FREE_SQL}", [session_id]) is None


async def list_public_sessions(db: Db, provider_id: str, days: int = 28) -> list[PublicSession]:
    return await db.query(
        f"{repo.SESSION_SELECT} {repo.PUBLIC_SQL} AND {repo.COACH_FREE_SQL} ORDER BY s.starts_at, s.id", [provider_id, days, clock.business_now()]
    )


async def my_session_states(db: Db, user_id: str, session_ids: list[str]) -> dict[str, MySessionState]:
    rows = await db.query(repo.MY_STATES_SQL, [session_ids, user_id]) if session_ids else []
    states: dict[str, MySessionState] = {}
    for r in rows:
        if r["status"] in ("confirmed", "held"):
            state: MySessionState = "booked"
        elif r["status"] == "invited":
            state = "invited"
        elif r["status"] == "requested":
            state = "requested"
        else:
            state = "waitlisted"
        had = states.get(r["sessionId"])
        if had is None or STATE_RANK[state] < STATE_RANK[had]:
            states[r["sessionId"]] = state
    return states


async def mine_child_names(db: Db, user_id: str, session_ids: list[str]) -> dict[str, MineChild]:
    names: dict[str, MineChild] = {}
    if not session_ids:
        return names
    rows = await db.query(repo.MINE_NAMES_SQL, [session_ids, user_id])
    by_session: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        by_session.setdefault(r["sessionId"], []).append(r)
    for session_id, own in by_session.items():
        only = own[0] if len(own) == 1 else None
        child = first_name(only["name"]) if only and only["name"] else None
        if only and only["status"] in ("confirmed", "held") and only["guardian"] is True and only["removed"] is False and child:
            names[session_id] = {"firstName": child}
    return names


async def offered_sessions(
    db: Db, provider_id: str, scope: Literal["upcoming", "past"], from_: str | None = None, to: str | None = None
) -> list[OfferedSession]:
    if scope == "past" and from_ and to and from_ > to:
        raise AppError("invalid_input", "The first day is after the last day.")
    now = clock.business_now()
    if scope == "upcoming":
        rows = await db.query(repo.OFFERED_SESSIONS_SQL % ("s.ends_at > $2::timestamptz", "ASC", "ASC"), [provider_id, now])
    else:
        rows = await db.query(repo.OFFERED_SESSIONS_SQL % (repo.OFFERED_PAST_SESSIONS, "DESC", "DESC"), [provider_id, now, from_, to])
    totals, owed = await session_totals.session_totals_and_owed(db, provider_id, [r["id"] for r in rows])
    solo = [r for r in rows if r["kind"] in ("private", "hitting")]
    parts = await db.query(repo.SOLO_PARTS_SQL, [[r["id"] for r in solo]]) if solo else []
    amounts, solo_owed = await session_totals.booking_totals_and_owed(db, provider_id, [p["bookingId"] for p in parts])
    by_session = {p["sessionId"]: p for p in parts}
    if scope == "upcoming":
        events = await db.query(
            repo.OFFERED_EVENTS_SQL
            % (
                "COALESCE(max(d.ends_at) FILTER (WHERE d.status <> 'cancelled'), max(d.ends_at)) > $2::timestamptz",
                "COALESCE(max(d.ends_at) FILTER (WHERE d.status <> 'cancelled'), max(d.ends_at)) ASC",
                "ASC",
            ),
            [provider_id, now],
        )
    else:
        events = await db.query(
            repo.OFFERED_EVENTS_SQL % (repo.OFFERED_PAST_EVENTS, f"{repo.OFFERED_EVENT_END} DESC", "DESC"),
            [provider_id, now, from_, to],
        )
    event_sums, event_due = await session_totals.event_totals_and_owed(db, provider_id, [e["id"] for e in events])
    out: list[OfferedSession] = []
    for r in rows:
        one = by_session.get(r["id"]) if r["kind"] in ("private", "hitting") else None
        out.append(
            {
                "id": r["id"],
                "offeringId": r["offeringId"],
                "eventId": None,
                "title": r["title"],
                "kind": r["kind"],
                "startsAt": r["startsAt"],
                "endsAt": r["endsAt"],
                "timezone": r["timezone"],
                "status": r["status"],
                "totalCents": totals.get(r["id"], 0),
                "receivedCents": max(0, totals.get(r["id"], 0) - owed.get(r["id"], 0)),
                "counterpart": one["name"] if one else None,
                "bookingAmountCents": amounts.get(one["bookingId"], 0) if one else None,
                "unsettled": (solo_owed.get(one["bookingId"], 0) > 0) if one else (owed.get(r["id"], 0) > 0),
            }
        )
    for e in events:
        out.append(
            {
                "id": e["id"],
                "offeringId": None,
                "eventId": e["id"],
                "title": e["title"],
                "kind": e["kind"],
                "startsAt": e["startsAt"],
                "endsAt": e["endsAt"],
                "timezone": e["timezone"],
                "status": e["status"],
                "totalCents": event_sums.get(e["id"], 0),
                "receivedCents": max(0, event_sums.get(e["id"], 0) - event_due.get(e["id"], 0)),
                "counterpart": None,
                "bookingAmountCents": None,
                "unsettled": (event_due.get(e["id"], 0) > 0),
            }
        )
    out.sort(key=lambda r: r["id"])
    out.sort(key=lambda r: clock.ms(r["startsAt"]), reverse=(scope != "upcoming"))
    return out


async def offered_past_months(db: Db, provider_id: str) -> list[PastMonth]:
    now = clock.business_now()
    counts: dict[tuple[int, int], int] = {}
    for row in await db.query(repo.OFFERED_SESSION_MONTHS_SQL, [provider_id, now]):
        key = (row["year"], row["month"])
        counts[key] = counts.get(key, 0) + row["count"]
    for row in await db.query(repo.OFFERED_EVENT_MONTHS_SQL, [provider_id, now]):
        key = (row["year"], row["month"])
        counts[key] = counts.get(key, 0) + row["count"]
    return [{"year": year, "month": month, "count": counts[(year, month)]} for year, month in sorted(counts, reverse=True)]


def _action_flags(session: SessionView, scheduled: bool, started: bool, ended: bool, later_today: bool, stopped: bool) -> SessionActions:
    return {
        "change": scheduled and not started,
        "cancel": scheduled and not ended,
        "rainOut": scheduled and (not started or later_today),
        "addStudent": scheduled and not started and session["seatsTaken"] < session["capacity"] and not stopped,
        "addEveryWeek": not session["oneTime"] and not stopped,
        "editSeries": not stopped,
    }


async def managed_session(db: Db, provider_id: str, session_id: str) -> ManagedSession:
    session = await get_session(db, session_id)
    if not session or session["providerId"] != provider_id:
        day = await managed_event_day(db, provider_id, session_id)
        if day:
            return day
        raise fail.not_found("Session")
    at = clock.business_now()
    started = clock.ms(session["startsAt"]) <= clock.ms(at)
    scheduled = session["status"] == "scheduled"
    ended = clock.ms(session["endsAt"]) <= clock.ms(at)
    later_today = False
    tz_row = await maybe_one(db, edit_repo.PROVIDER_TZ_SQL, [provider_id])
    assert tz_row is not None
    tz = str(tz_row["tz"])
    if scheduled and started:
        day = str(ttime.zoned_parts(session["startsAt"], tz)["date"])
        later_today = bool(await maybe_one(db, edit_repo.LATER_TODAY_SQL, [provider_id, ttime.zoned_to_utc(ttime.add_days(day, 1), "00:00", tz), at]))
    rain_out = scheduled and (not started or later_today)
    day_text = ttime.format_date_time(session["startsAt"], tz, {"hour": None, "minute": None})
    date = str(ttime.zoned_parts(session["startsAt"], tz)["date"])
    day_ids = (
        [
            r["id"]
            for r in await db.query(
                edit_repo.DAY_IDS_SQL, [provider_id, ttime.zoned_to_utc(date, "00:00", tz), ttime.zoned_to_utc(ttime.add_days(date, 1), "00:00", tz), at]
            )
        ]
        if rain_out
        else []
    )
    stopped = session["offeringStatus"] != "active"
    names: str | None = None
    if stopped and session["seatsTaken"]:
        row = await maybe_one(db, edit_repo.STOPPED_NAMES_SQL, [session_id])
        names = row["names"] if row else None
    invitees = (await session_invitees(db, [session_id])).get(session_id, [])
    counts = await series_status.change_counts(db, session_id)
    if session["status"] == "cancelled":
        label = SESSION_STATUS_COPY["cancelled"]
    elif stopped:
        label = fill(SERIES_GAP_COPY["stoppedBooked"], names=names) if names else SERIES_GAP_COPY["stoppedSeats"]
    else:
        label = fmt.coach_seats_label(session["seatsTaken"], session["capacity"], session["waitlistCount"], session["invitedCount"], session["offeredCount"])
    focus = (
        cast("EditableFocus | None", {**focus_view((await session_focus(db, [session_id])).get(session_id, [])), "canEdit": True})
        if session["kind"] != "hitting"
        else None
    )
    from app.domains.bookings.service.move_views import move_request_for

    answer = ManagedSession(
        **session,
        ended=ended,
        moveRequest=await move_request_for(db, session_id, {"kind": "coach", "userId": session["providerUserId"]}),
        invitees=invitees,
        isInvite=len(invitees) > 0,
        changeCounts=counts,
        seatsText=label,
        queueText=fmt.queue_text(session["waitlistCount"], session["requestedCount"]),
        rainOutConfirm=await rain_out_confirm_text(db, day_ids, day_text, session["started"]) if rain_out else None,
        whoText=(await session_who(db, [session_id])).get(session_id),
        inviteText=await invite_text(db, session_id=session_id) if scheduled else None,
        cancelConfirm=await cancel_confirm_text(db, session) if scheduled and not ended else None,
        focus=focus,
        actions=_action_flags(session, scheduled, started, ended, later_today, stopped),
        clash=await series_status.session_clash(db, provider_id, session["providerUserId"], session_id, session["startsAt"], session["endsAt"], tz, scheduled),
    )
    answer["started"] = started
    answer["cancelSummary"] = await session_cancel_svc.cancel_summary(db, session)
    return answer


async def managed_event_day(db: Db, provider_id: str, day_id: str) -> ManagedSession | None:
    rows = await db.query(edit_repo.EVENT_DAY_SQL, [day_id, provider_id])
    if not rows:
        return None
    row = rows[0]
    at = clock.business_now()
    started = clock.ms(row["startsAt"]) <= clock.ms(at)
    ended = clock.ms(row["endsAt"]) <= clock.ms(at)
    scheduled = row["dayStatus"] == "scheduled"
    from app.domains.bookings.service.move_views import open_day_request

    return {
        "id": row["dayId"],
        "offeringId": row["eventId"],
        "providerId": provider_id,
        "providerUserId": row["providerUserId"],
        "providerSlug": row["providerSlug"],
        "providerName": row["providerName"],
        "kind": "group",
        "title": row["title"],
        "description": row["description"],
        "discipline": None,
        "audience": row["audience"],
        "visibility": "invite",
        "startsAt": row["startsAt"],
        "endsAt": row["endsAt"],
        "timezone": row["timezone"],
        "capacity": row["capacity"] if row["capacity"] is not None else 0,
        "priceCents": 0,
        "methods": row["methods"],
        "cardTiming": None,
        "takesCards": False,
        "acceptsCredits": False,
        "levelSystem": None,
        "levelMin": None,
        "levelMax": None,
        "levelTiers": None,
        "ageMin": None,
        "ageMax": None,
        "status": "scheduled" if scheduled else "cancelled",
        "oneTime": True,
        "offeringStatus": "active",
        "started": started,
        "ended": ended,
        "cancelReason": row["cancelReason"],
        "cancelReasonKey": None,
        "cancelNote": None,
        "courtStatus": "unknown",
        "courtConfirmation": None,
        "courtId": None,
        "locationName": row["locationName"],
        "locationAddress": row["locationAddress"],
        "locationNote": row["locationNote"],
        "courtBookingUrl": None,
        "courtBookingNote": None,
        "note": None,
        "seatsTaken": row["taken"],
        "waitlistCount": 0,
        "requestedCount": 0,
        "invitedCount": 0,
        "changeCounts": {"rev": None, "pending": 0, "accepted": 0, "declined": 0},
        "moveRequest": await open_day_request(db, row["dayId"], {"kind": "coach", "userId": row["providerUserId"]}),
        "eventId": row["eventId"],
        "optionId": None,
        "eventTitle": row["title"],
        "cancelWindowHours": 0,
        "lateCancelFeePct": 0,
        "noShowFeePct": 0,
        "invitees": [],
        "isInvite": False,
        "seatsText": f"{row['taken']} of {row['capacity']} signed up" if row["capacity"] else f"{row['taken']} signed up",
        "queueText": None,
        "whoText": None,
        "inviteText": None,
        "cancelConfirm": None,
        "rainOutConfirm": None,
        "focus": None,
        "actions": {"change": False, "cancel": False, "rainOut": False, "addStudent": False, "addEveryWeek": False, "editSeries": False},
        "clash": await series_status.event_day_clash(db, provider_id, row),
    }
