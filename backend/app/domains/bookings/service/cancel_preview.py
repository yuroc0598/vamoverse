from __future__ import annotations

from typing import TYPE_CHECKING, Literal, TypedDict

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.players import get_player
from app.domains.bookings.repo import cancel_preview as repo
from app.domains.bookings.repo import cancelling as cancelling_repo
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.repo import records as booking_repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service import records
from app.domains.bookings.service.cancel_quote import _card_fee, build_cancel_quote, quote_version
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.bookings.service.records import as_dt, one_on_one_clash, seat_genders
from app.domains.bookings.service.terms import booking_card
from app.domains.payments.service.direct import claim_for, claim_left, sent_claim_of
from app.domains.payments.service.orders import fee_shares
from app.domains.schedule.service import sessions as sched_sessions
from app.shared import time as time
from app.shared.format import name_list
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.bookings.types import (
        Booking,
        CancelPreviewFamily,
        CancelPreviewLine,
        CancelPreviewReported,
        CancelPreviewSession,
        CoachCancelPreview,
        RemovePreview,
    )
    from app.domains.events.types import CancelRegRow
    from app.domains.schedule.types import SessionView

TOLD_STATUSES = ("confirmed", "held", "invited", "requested", "offered")


class CampDayPreview(TypedDict):
    session: CancelPreviewSession
    rows: list[CancelRegRow]
    waitlisted: int
    invitesClosed: int
    invitesStay: int


async def payer_first(t: Db, user_id: str) -> str:
    row = await maybe_one(t, booking_repo.USER_NAME_BY_ID, [user_id])
    return first_name((row or {}).get("name") or "")


async def kids_by_birth(t: Db, player_ids: list[str]) -> list[str]:
    rows = await t.query(repo.KIDS_BY_BIRTH, [player_ids])
    return [first_name(r["name"]) for r in rows]


def add_reported(bucket: dict[str, CancelPreviewReported], user_id: str, name: str, cents: int) -> None:
    prior = bucket.get(user_id)
    if prior is None:
        bucket[user_id] = {"name": name, "amountCents": cents}
    else:
        prior["amountCents"] += cents


def family_name(payer: str, kids: list[str]) -> str:
    if kids == [payer]:
        return payer
    listed = name_list(kids)
    return f"{payer} · {listed}" if payer else listed


def _open_line(amount: int, order_id: str | None) -> CancelPreviewLine:
    return {"way": "open", "method": None, "amountCents": amount, "priceCents": None, "cardFeeCents": None, "lessons": None, "orderId": order_id}


def _arrived_line(method: str | None, amount: int) -> CancelPreviewLine:
    return {"way": "direct", "method": method, "amountCents": amount, "priceCents": None, "cardFeeCents": None, "lessons": None, "ifArrived": True}


def camp_row_lines(row: CancelRegRow) -> tuple[list[CancelPreviewLine], int, int]:
    lines: list[CancelPreviewLine] = []
    if row["cardCents"] > 0:
        fee = row.get("cardFeeCents", 0)
        split = fee > 0
        lines.append(
            {
                "way": "card",
                "method": None,
                "amountCents": row["cardCents"],
                "priceCents": row["cardCents"] - fee if split else None,
                "cardFeeCents": fee if split else None,
                "lessons": None,
            }
        )
    if row["outsideCents"] > 0:
        lines.append({"way": "direct", "method": row["method"], "amountCents": row["outsideCents"], "priceCents": None, "cardFeeCents": None, "lessons": None})
    if row["billCents"] > 0:
        lines.append(_open_line(row["billCents"], row["orderId"]))
    if row["claimCents"] > 0:
        lines.append(_arrived_line(row["claimMethod"], row["claimCents"]))
    if not lines and row["claimCents"] <= 0:
        lines.append({"way": "nothing", "method": None, "amountCents": 0, "priceCents": None, "cardFeeCents": None, "lessons": None})
    return lines, row["cardCents"], row["outsideCents"]


def merge_lines(lines: list[CancelPreviewLine]) -> list[CancelPreviewLine]:
    merged: list[CancelPreviewLine] = []
    for line in lines:
        key = ("open", line.get("orderId")) if line["way"] == "open" else (line["way"], line["method"], line.get("ifArrived") or False)
        for have in merged:
            have_key = ("open", have.get("orderId")) if have["way"] == "open" else (have["way"], have["method"], have.get("ifArrived") or False)
            if have_key == key:
                have["amountCents"] += line["amountCents"]
                if have["priceCents"] is not None or line["priceCents"] is not None:
                    have["priceCents"] = (have["priceCents"] or 0) + (line["priceCents"] or 0)
                if have["cardFeeCents"] is not None or line["cardFeeCents"] is not None:
                    have["cardFeeCents"] = (have["cardFeeCents"] or 0) + (line["cardFeeCents"] or 0)
                if have["lessons"] is not None or line["lessons"] is not None:
                    have["lessons"] = (have["lessons"] or 0) + (line["lessons"] or 0)
                break
        else:
            merged.append({**line})
    return merged


async def _group_bill_drop(t: Db, group: list[Booking], order_id: str | None) -> int:
    mine = sum(b["priceCents"] + (b.get("feeShareCents") or 0) for b in group)
    if not order_id:
        return mine
    members = await t.query(repo.ORDER_BILL_MEMBERS, [order_id])
    rest = [m for m in members if m["id"] not in {b["id"] for b in group}]
    return mine + sum(m["share"] for m in rest) - sum(fee_shares([m["price"] for m in rest]))


async def _coach_lines(t: Db, booking: Booking, session: SessionView) -> tuple[list[CancelPreviewLine], int, int, CancelPreviewReported | None]:
    price = booking["priceCents"]
    reported: CancelPreviewReported | None = None
    rows = await claim_for(t, "bookings", booking["id"])
    claim = sent_claim_of(rows) if rows else None
    if claim and booking["paymentStatus"] != "paid_external":
        left = claim_left(claim)
        name = await payer_first(t, booking["bookedByUserId"])
        reported = {"name": name, "amountCents": claim["amountCents"]}
        line = _arrived_line(claim["method"], left)
        return [line], 0, left, reported
    if booking["paymentStatus"] == "paid":
        fee = _card_fee(booking, (await booking_card(t, booking["id"]))["cardFeeCents"])
        total = price + fee
        return [{"way": "card", "method": None, "amountCents": total, "priceCents": price, "cardFeeCents": fee, "lessons": None}], total, 0, None
    if booking["paymentStatus"] == "paid_external":
        method = None if booking["payMethod"] == "card" else booking["payMethod"]
        return [{"way": "direct", "method": method, "amountCents": price, "priceCents": None, "cardFeeCents": None, "lessons": None}], 0, price, None
    if booking["paymentStatus"] == "credit":
        return [{"way": "prepaid", "method": None, "amountCents": 0, "priceCents": None, "cardFeeCents": None, "lessons": 1}], 0, 0, None
    if price <= 0:
        return [{"way": "nothing", "method": None, "amountCents": 0, "priceCents": None, "cardFeeCents": None, "lessons": None}], 0, 0, None
    if booking["paymentStatus"] in ("due", "charging", "failed"):
        if booking["payMethod"] is None or booking["payMethod"] == "card":
            return [], 0, 0, None
        return [_open_line(price, booking.get("orderId"))], 0, 0, None
    return [{"way": "nothing", "method": None, "amountCents": 0, "priceCents": None, "cardFeeCents": None, "lessons": None}], 0, 0, None


async def _session_rows(t: Db, session: SessionView) -> tuple[list[Booking], list[Booking]]:
    rows = await t.query(repo.SESSION_OPEN, [session["id"], list(OPEN_STATUSES)])
    told = [b for b in rows if b["status"] in TOLD_STATUSES]
    waitlisted = [b for b in rows if b["status"] == "waitlisted"]
    return told, waitlisted


async def build_session_preview(t: Db, provider_id: str, session_id: str) -> CoachCancelPreview:
    session = await sched_sessions.require_session(t, session_id)
    if session["providerId"] != provider_id:
        raise fail.not_found("Session")
    return await _preview_for_sessions(t, [session])


async def build_day_preview(t: Db, provider_id: str, date: str, camp_days: list[CampDayPreview] | None = None) -> CoachCancelPreview:
    tz_rows = await maybe_one(t, commands_repo.PROVIDER_TZ, [provider_id])
    tz = (tz_rows or {})["tz"]
    start = time.zoned_to_utc(date, "00:00", tz)
    end = time.zoned_to_utc(time.add_days(date, 1), "00:00", tz)
    ids = [r["id"] for r in await t.query(commands_repo.DAY_SESSIONS, [provider_id, start, end, clock.business_now()])]
    sessions = [await sched_sessions.require_session(t, sid) for sid in ids]
    return await _preview_for_sessions(t, sessions, camp_days or [])


async def _preview_for_sessions(t: Db, sessions: list[SessionView], camp_days: list[CampDayPreview] | None = None) -> CoachCancelPreview:
    days = camp_days or []
    adults_only = bool(sessions) and not days and all(s["audience"] == "adults" for s in sessions)
    by_unit: dict[str, list[tuple[Booking, SessionView]]] = {}
    camp_by_unit: dict[str, list[CancelRegRow]] = {}
    waitlisted: list[Booking] = []
    camp_waitlisted = 0
    invites_close = 0
    invites_stay = 0
    seed: list[str] = []
    for session in sessions:
        told, waiting = await _session_rows(t, session)
        waitlisted.extend(waiting)
        invites_close += sum(1 for b in told if b["status"] == "invited")
        seed.append(f"{session['id']}:{session['status']}:{clock.ms(as_dt(session['startsAt']))}")
        for booking in sorted(told, key=lambda b: b["id"]):
            key = (booking["playerId"] or booking["id"]) if adults_only else booking["bookedByUserId"]
            by_unit.setdefault(key, []).append((booking, session))
    for day in days:
        camp_waitlisted += day["waitlisted"]
        invites_close += day["invitesClosed"]
        invites_stay += day["invitesStay"]
        seed.append(f"{day['session']['id']}:{day['session']['startsAt']}")
        for row in sorted(day["rows"], key=lambda r: (r["bookedByUserId"], r["playerName"], r["registrationId"])):
            camp_by_unit.setdefault(row["bookedByUserId"], []).append(row)
    pairs = [b for group in by_unit.values() for b, _ in group]
    seed.extend(await _money_seed(t, [b["id"] for b in pairs]))
    seed.extend(await _order_seed(t, sorted({o for b in pairs if (k := _due_card_key(b)) and (o := k[0])})))
    families, reported, card_cents, coach_cents = await _unit_families(t, by_unit, camp_by_unit, adults_only, seed)
    families.sort(key=lambda f: f["name"])
    reported.sort(key=lambda r: (r["name"], r["amountCents"]))
    seed.extend(f"w:{b['id']}" for b in sorted(waitlisted, key=lambda b: b["id"]))
    told_count = len(set(by_unit) | set(camp_by_unit))
    names = [f["name"].split(" · ")[0] for f in families][:3] if not adults_only else [f["name"] for f in families][:3]
    lesson_entries: list[CancelPreviewSession] = [{"id": s["id"], "title": s["title"], "startsAt": s["startsAt"]} for s in sessions]
    entries = lesson_entries + [day["session"] for day in days]
    entries.sort(key=lambda e: e["startsAt"])
    empty = told_count == 0 and not waitlisted and camp_waitlisted == 0 and invites_close == 0
    total = card_cents + coach_cents
    return {
        "version": quote_version(total, total, "|".join(seed), None),
        "reasonNeeded": not empty,
        "empty": empty,
        "sessions": entries,
        "told": {"count": told_count, "unit": "player" if adults_only else "family", "names": names},
        "waitlistCount": len(waitlisted) + camp_waitlisted,
        "invitesClose": invites_close,
        "invitesStay": invites_stay,
        "cardCents": card_cents,
        "coachCents": coach_cents,
        "reportedPayments": reported,
        "families": families,
    }


def _due_card_key(booking: Booking) -> tuple[str | None, Literal["open", "card_later"]] | None:
    if booking["paymentStatus"] in ("due", "charging", "failed") and (booking["payMethod"] is None or booking["payMethod"] == "card"):
        return (booking.get("orderId"), "card_later" if booking.get("cardTiming") else "open")
    return None


async def _money_seed(t: Db, booking_ids: list[str]) -> list[str]:
    if not booking_ids:
        return []
    rows = await t.query(repo.BOOKING_MONEY, [booking_ids])
    out = []
    for m in sorted(rows, key=lambda r: r["id"]):
        out.append(
            "m:"
            + ":".join(
                str(m[k])
                for k in (
                    "id",
                    "sessionId",
                    "status",
                    "paymentStatus",
                    "priceCents",
                    "feeShareCents",
                    "cardTiming",
                    "payMethod",
                    "packagePurchaseId",
                    "orderId",
                    "sentCents",
                    "sentMethod",
                    "sentBackCents",
                    "balanceDueCents",
                    "paidExternalAt",
                    "movedAt",
                    "cancelReportedCents",
                    "cancelReportedMethod",
                    "ruleNoShowFeePct",
                    "ruleLateCancelFeePct",
                    "paidCents",
                    "refundRequestedCents",
                )
            )
        )
    return out


async def _order_seed(t: Db, order_ids: list[str]) -> list[str]:
    if not order_ids:
        return []
    return [f"o:{m['orderId']}:{m['id']}:{m['price']}:{m['share']}:{m['status']}:{m['paymentStatus']}" for m in await t.query(repo.ORDER_MONEY, [order_ids])]


async def _unit_families(
    t: Db,
    by_unit: dict[str, list[tuple[Booking, SessionView]]],
    camp_by_unit: dict[str, list[CancelRegRow]],
    adults_only: bool,
    seed: list[str],
) -> tuple[list[CancelPreviewFamily], list[CancelPreviewReported], int, int]:
    families: list[CancelPreviewFamily] = []
    bucket: dict[str, CancelPreviewReported] = {}
    card_cents = 0
    coach_cents = 0
    for key in sorted(set(by_unit) | set(camp_by_unit)):
        rows = sorted(by_unit.get(key, []), key=lambda pair: (pair[0]["playerName"], pair[0]["id"]))
        lines: list[CancelPreviewLine] = []
        due_card: dict[tuple[str | None, Literal["open", "card_later"]], list[Booking]] = {}
        for booking, session in rows:
            spot, card, coach, rep = await _coach_lines(t, booking, session)
            lines.extend(spot)
            card_cents += card
            coach_cents += coach
            if rep:
                add_reported(bucket, booking["bookedByUserId"], rep["name"], rep["amountCents"])
            seed.append(f"{booking['id']}:{booking['status']}:{booking['paymentStatus']}:{booking['priceCents']}:{card + coach}")
            keyed = _due_card_key(booking)
            if keyed is not None:
                due_card.setdefault(keyed, []).append(booking)
        for row in camp_by_unit.get(key, []):
            spot, card, coach = camp_row_lines(row)
            lines.extend(spot)
            card_cents += card
            coach_cents += coach
            if row["claimCents"] > 0:
                add_reported(bucket, key, await payer_first(t, key), row["claimCents"])
            seed.append(
                f"{row['registrationId']}:{row['status']}:{row['method']}:{row['cardCents']}:{row['outsideCents']}:{row['claimCents']}:{row['billCents']}"
            )
        for (order_id, way), group in due_card.items():
            drop = await _group_bill_drop(t, group, order_id)
            lines.append({"way": way, "method": None, "amountCents": drop, "priceCents": None, "cardFeeCents": None, "lessons": None, "orderId": order_id})
        if adults_only:
            name = rows[0][0]["playerName"]
        else:
            kids = await kids_by_birth(
                t, list({b["playerId"] for b, _ in rows if b["playerId"]} | {r["playerId"] for r in camp_by_unit.get(key, []) if r["playerId"]})
            )
            name = family_name(await payer_first(t, key), kids)
        families.append({"name": name, "lines": merge_lines(lines)})
    return families, list(bucket.values()), card_cents, coach_cents


async def _offered_name(t: Db, session: SessionView) -> str | None:
    if session["status"] != "scheduled" or clock.ms(as_dt(session["startsAt"])) <= clock.ms(clock.business_now()):
        return None
    if await one_on_one_clash(t, session):
        return None
    genders = await seat_genders(t, session["id"])
    if len(genders) > session["capacity"]:
        return None
    for candidate in await t.query(repo.WAITLIST_ORDER, [session["id"], session["providerId"]]):
        player = await get_player(t, candidate["playerId"]) if candidate["playerId"] else None
        if player is None or not check_eligibility(session, player, len([g for g in genders if g == player["gender"]]))["ok"]:
            continue
        return first_name(candidate["playerName"])
    return None


async def build_remove_preview(t: Db, provider_id: str, booking_id: str) -> RemovePreview:
    booking = await records.require_booking(t, booking_id)
    if booking["providerId"] != provider_id:
        raise fail.not_found("Booking")
    if booking["status"] not in OPEN_STATUSES:
        raise fail.conflict("This booking is already closed.", {"reason": "booking_cancelled"})
    session = await sched_sessions.require_session(t, booking["sessionId"])
    family = await t.query(cancelling_repo.FAMILY_SESSION_BOOKINGS, [booking["sessionId"], booking["bookedByUserId"]])
    confirmed = [b for b in family if b["status"] == "confirmed"]
    quote = await build_cancel_quote(t, session, confirmed)
    lines, _, _, _ = await _coach_lines(t, booking, session)
    if not lines:
        way = "card_later" if booking.get("cardTiming") else "open"
        drop = await _group_bill_drop(t, [booking], booking.get("orderId"))
        lines = [{"way": way, "method": None, "amountCents": drop, "priceCents": None, "cardFeeCents": None, "lessons": None}]
    back = lines[0]
    offered = await _offered_name(t, session)
    return {
        "version": quote["version"],
        "reasonNeeded": True,
        "playerName": booking["playerName"],
        "sessionTitle": session["title"],
        "startsAt": session["startsAt"],
        "refund": {
            "way": back["way"],
            "method": back["method"],
            "priceCents": back["priceCents"] if back["priceCents"] is not None else back["amountCents"],
            "cardFeeCents": back["cardFeeCents"] if back["cardFeeCents"] is not None else 0,
            "totalCents": back["amountCents"],
        },
        "offeredName": offered,
    }
