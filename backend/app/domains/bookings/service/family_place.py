from __future__ import annotations

import hashlib
import re
from typing import TYPE_CHECKING, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.domains.bookings.repo import family as repo
from app.domains.bookings.service import eligibility as elig_svc
from app.domains.bookings.service import orders as orders_svc
from app.domains.bookings.service import placing as placing_svc
from app.domains.bookings.service import records
from app.domains.bookings.service.payment_scope import is_per_lesson
from app.domains.bookings.types import SeatAsk
from app.shared.names import first_name
from app.shared.wording import ORDER_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.bookings.types import Booking, FamilyFit, FamilySeats, PlacedFamily
    from app.domains.schedule.types import SessionView


def names_text(names: list[str]) -> str:
    if len(names) <= 1:
        return "".join(names)
    return f"{', '.join(names[:-1])}{ORDER_COPY['and']}{names[-1]}"


async def _spots_left(t: Db, session: SessionView) -> int:
    rows = await t.query(repo.COUNT_SEATS, [session.get("id"), clock.business_now()])
    return max(0, session.get("capacity", 0) - rows[0]["n"])


async def family_fits(t: Db, session: SessionView, players: list[Player]) -> list[FamilyFit]:
    left = await _spots_left(t, session)
    gender_rows = await t.query(repo.SEAT_GENDERS, [session.get("id"), clock.business_now()])
    genders = [r["gender"] for r in gender_rows]
    out: list[FamilyFit] = []
    for player in players:
        booked = await maybe_one(t, repo.BOOKED_EXISTS, [session.get("id"), player.get("id")])
        if booked:
            out.append({"player": player, "status": "invited" if booked.get("status") == "invited" else "booked", "reason": None})
            continue
        result = elig_svc.check_eligibility(session, player, len([g for g in genders if g == player.get("gender")]))
        if not result.get("ok"):
            out.append({"player": player, "status": "ineligible", "reason": result.get("reason")})
            continue
        if result.get("needsApproval"):
            out.append({"player": player, "status": "needsOk", "reason": result.get("reason")})
            continue
        if left <= 0:
            out.append({"player": player, "status": "full", "reason": None})
            continue
        left -= 1
        genders.append(player.get("gender"))
        out.append({"player": player, "status": "ok", "reason": None})
    return out


def settle_date_fits(fits: list[FamilyFit], weekly: bool) -> dict[str, str]:
    crowded = weekly and any(f["status"] == "full" for f in fits)
    out: dict[str, str] = {}
    for f in fits:
        pid = f["player"].get("id") or ""
        if f["status"] == "ok":
            out[pid] = "wait" if crowded else "book"
        elif f["status"] == "full":
            out[pid] = "wait"
        elif f["status"] == "invited":
            out[pid] = "booked"
        else:
            out[pid] = f["status"]
    return out


def _sort_result(result: PlacedFamily, b: Booking) -> None:
    if b.get("status") == "waitlisted":
        result["waitlisted"].append(b)
    elif b.get("status") == "requested":
        result["requested"].append(b)
    else:
        result["booked"].append(b)


async def _book_ok_players(
    t: Db,
    session: SessionView,
    ok: list[Player],
    seats: FamilySeats,
    request_id: str,
    result: PlacedFamily,
    version: str | None = None,
    supersedes: str | None = None,
) -> None:
    booked_by_user_id, method = seats.booked_by_user_id, seats.method
    if len(ok) > 1 and not is_per_lesson(session):
        short_id = f"{request_id}:{session.get('id')}"
        ref = short_id if len(request_id) + len(str(session.get("id"))) < 64 else hashlib.sha256(short_id.encode()).hexdigest()[:48]
        placed = await orders_svc.place_booking_order(
            t,
            {
                "session": session,
                "players": ok,
                "bookedByUserId": booked_by_user_id,
                "method": method,
                "requestId": ref,
                "weekly": seats.weekly,
            },
        )
        result["orderIds"].append(placed["orderId"])
        result["paymentIds"].extend(placed["paymentIds"])
        for b in placed["bookings"]:
            _sort_result(result, b)
        return
    for player in ok:
        placed = await placing_svc.place_booking(
            t,
            ask=SeatAsk(
                session=session,
                player=player,
                booked_by_user_id=booked_by_user_id,
                method=method,
                version=version,
                supersedes_request_id=supersedes if len(ok) == 1 else None,
                weekly=seats.weekly,
            ),
            use_credit=seats.use_credit,
        )
        payment_id = placed.get("paymentId")
        if payment_id:
            result["paymentIds"].append(payment_id)
        _sort_result(result, placed["booking"])


async def _book_rest_players(
    t: Db, session: SessionView, seats: FamilySeats, fits: list[FamilyFit], result: PlacedFamily, waitlist_only_ids: set[str] | None = None
) -> None:
    book, waitlist, request, booked_by_user_id, method = seats.book, seats.waitlist, seats.request, seats.booked_by_user_id, seats.method
    solo = len(book) + len(waitlist) + len(request) == 1
    version, supersedes = seats.version, seats.supersedes_request_id if solo else None
    for f in [x for x in fits if x["status"] == "booked"]:
        existing = await maybe_one(t, repo.BOOKED_EXISTS, [session.get("id"), f["player"].get("id")])
        if existing:
            _sort_result(result, await records.require_booking(t, existing["id"]))
    listed = {p.get("id") for p in book}
    rest = (
        [f["player"] for f in fits if f["status"] in ("needsOk", "full")]
        + [p for p in request if p.get("id") not in listed]
        + [p for p in waitlist if p.get("id") not in listed and not any(r.get("id") == p.get("id") for r in request)]
    )
    for player in rest:
        try:
            placed = await placing_svc.place_booking(
                t,
                ask=SeatAsk(
                    session=session,
                    player=player,
                    booked_by_user_id=booked_by_user_id,
                    method=method,
                    version=version,
                    supersedes_request_id=supersedes,
                    waitlist_only=True if waitlist_only_ids and player.get("id") in waitlist_only_ids else None,
                    weekly=seats.weekly,
                ),
                use_credit=False,
            )
            payment_id = placed.get("paymentId")
            if payment_id:
                result["paymentIds"].append(payment_id)
            _sort_result(result, placed["booking"])
        except AppError as error:
            raise AppError(
                error.code,
                text.fill(ORDER_COPY["notEligible"], name=first_name(player.get("displayName", "")), reason=error.message),
                {**(error.details or {}), "playerId": player.get("id")},
            ) from error


async def place_family(t: Db, *, seats: FamilySeats, request_id: str, day_before: bool, auto_waitlist: bool, weekly: bool = False) -> PlacedFamily:
    session: SessionView = seats.session
    if day_before and seats.method == "card":
        session = {**session, "cardTiming": "day_before"}
    fits = await family_fits(t, session, seats.book)
    bad = next((f for f in fits if f["status"] == "ineligible"), None)
    if bad:
        raise fail.forbidden(
            text.fill(ORDER_COPY["notEligible"], name=first_name(bad["player"].get("displayName", "")), reason=bad["reason"] or ""),
            {"reason": "not_eligible", "playerId": bad["player"]["id"]},
        )
    ask_ids = {p.get("id") for p in seats.request}
    unasked = next((f for f in fits if f["status"] == "needsOk" and f["player"].get("id") not in ask_ids), None)
    if unasked:
        raise fail.conflict(
            text.fill(
                text.fill_all(ORDER_COPY["needsOkFirst"], name=first_name(unasked["player"].get("displayName", ""))),
                coach=first_name(session.get("providerName", "")),
            ),
            {"reason": "needs_approval", "playerId": unasked["player"]["id"]},
        )
    wait_ids = {p.get("id") for p in seats.waitlist}
    full = [f for f in fits if f["status"] == "full"]
    stuck = next((f for f in full if f["player"].get("id") not in wait_ids and not auto_waitlist), None)
    if stuck:
        left = await _spots_left(t, session)
        if left <= 0:
            copy = ORDER_COPY["noneLeft"]
        elif left == 1:
            copy = ORDER_COPY["notEnoughSpotsOne"]
        else:
            copy = text.fill(ORDER_COPY["notEnoughSpots"], n=str(left))
        raise fail.conflict(copy, {"reason": "not_enough_spots", "spotsLeft": left})
    if weekly and any(f["status"] == "full" for f in fits):
        demoted: list[FamilyFit] = []
        for f in fits:
            if f["status"] == "ok":
                demoted.append({"player": f["player"], "status": "full", "reason": f["reason"]})
            else:
                demoted.append(f)
        fits = demoted
        forced = {f["player"].get("id") or "" for f in fits if f["status"] == "full"}
    else:
        forced = set()
    ok = [f["player"] for f in fits if f["status"] == "ok"]
    result: PlacedFamily = {"booked": [], "waitlisted": [], "requested": [], "orderIds": [], "paymentIds": []}
    solo = len(seats.book) + len(seats.waitlist) + len(seats.request) == 1
    await _book_ok_players(t, session, ok, seats, request_id, result, seats.version, seats.supersedes_request_id if solo else None)
    await _book_rest_players(t, session, seats, fits, result, forced or None)
    return result


def family_message(session: SessionView, sessions: int, r: PlacedFamily, payment: Literal["none", "now", "card"]) -> str:
    def unique(items: list[Booking]) -> list[str]:
        return list(dict.fromkeys(first_name(b.get("playerName", "")) for b in items))

    parts: list[str] = []
    booked = unique(r["booked"])
    if booked and payment != "none":
        parts.append(ORDER_COPY["saveCard"] if payment == "card" else ORDER_COPY["payNow"])
    elif booked:
        one = len(booked) == 1
        dates = len({b.get("sessionId") for b in r["booked"]})
        if sessions > 1:
            copy = ORDER_COPY["isBookedFor"] if one else ORDER_COPY["areBookedFor"]
        else:
            copy = ORDER_COPY["isBooked"] if one else ORDER_COPY["areBooked"]
        parts.append(text.fill(copy, names=names_text(booked), n=str(dates)))
    waiting = unique(r["waitlisted"])
    if waiting:
        dates = len({b.get("sessionId") for b in r["waitlisted"]})
        on_dates = text.fill(ORDER_COPY["onDates"], n=str(dates)) if sessions > 1 and dates < sessions else ""
        parts.append(text.fill(ORDER_COPY["isWaiting"] if len(waiting) == 1 else ORDER_COPY["areWaiting"], names=names_text(waiting), dates=on_dates))
    asked = unique(r["requested"])
    if asked:
        parts.append(
            text.fill_all(
                text.fill(ORDER_COPY["askedOne"] if len(asked) == 1 else ORDER_COPY["askedMany"], names=names_text(asked)),
                coach=first_name(session.get("providerName", "")),
            )
        )
    return " ".join(parts)


def reason_text(reason: str | None) -> str:
    lowered = re.sub(r"\.$", "", reason or "")
    return lowered[:1].lower() + lowered[1:] if lowered else lowered


async def merge_placed(t: Db, current: SessionView, merged: PlacedFamily, r: PlacedFamily) -> None:
    merged["booked"].extend(r["booked"])
    merged["waitlisted"].extend(r["waitlisted"])
    merged["requested"].extend(r["requested"])
    merged["orderIds"].extend(r["orderIds"])
    merged["paymentIds"].extend(r["paymentIds"])
    if current.get("kind") not in ("private", "hitting"):
        return
    from app.domains.bookings.service.lesson_requests import answer_on_booking

    for b in r["booked"]:
        pid = b.get("playerId")
        if b.get("status") == "confirmed" and pid:
            await answer_on_booking(t, current.get("providerId", ""), pid, b.get("id", ""))
