from __future__ import annotations

import asyncio
import hashlib
import json
from typing import TYPE_CHECKING, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.bookings.repo import family as repo
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.bookings.service import links, move_views, records
from app.domains.bookings.service import orders as orders_svc
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import request_versions as versions
from app.domains.bookings.service import sent as sent_svc
from app.domains.bookings.service.family_place import (
    family_fits,
    family_message,
    merge_placed,
    names_text,
    place_family,
    reason_text,
    settle_date_fits,
)
from app.domains.bookings.service.payment_scope import is_per_lesson
from app.domains.bookings.service.repeat_card import repeat_card_bookings
from app.domains.bookings.types import FamilySeats
from app.domains.coaches.service import setup as setup_svc
from app.domains.payments.service import orders as pay_orders
from app.domains.schedule.service import sessions as sched_sessions
from app.shared import time
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import ORDER_COPY

if TYPE_CHECKING:
    from collections.abc import Callable

    from app.domains.accounts.types import Actor, Player
    from app.domains.bookings.types import Booking, FamilyAsk, FamilyBooked, FamilyBooking, FamilyFit, PlacedFamily, QuoteAsk, QuoteOnceIn
    from app.domains.schedule.types import SessionView


async def repeat_sessions(t: Db, session: SessionView, until_date: str) -> list[SessionView]:
    weekly = await maybe_one(t, repo.WEEKLY_FLAG, [session.get("offeringId")])
    if not (weekly or {}).get("weekly"):
        raise fail.bad_request(ORDER_COPY["notWeekly"], {"reason": "not_weekly"})
    ids = await t.query(repo.REPEAT_IDS, [session.get("offeringId"), session.get("startsAt"), until_date, clock.business_now()])
    out = []
    for entry in ids:
        out.append(await sched_sessions.require_session(t, entry["id"]))
    return out


def _fit_name(f: FamilyFit) -> str:
    return first_name(f["player"].get("displayName", ""))


def _fit_ids(items: list[FamilyFit]) -> list[str | None]:
    return [f["player"].get("id") for f in items]


def _build_ask(
    session: SessionView,
    bad: list[FamilyFit],
    need: list[FamilyFit],
    full: list[FamilyFit],
    full_everywhere: list[FamilyFit],
    bookable: list[FamilyFit],
) -> FamilyAsk | None:
    def book_label(items: list[FamilyFit]) -> str:
        if len(items) == 1 and not need:
            return text.fill(ORDER_COPY["bookName"], name=_fit_name(items[0]))
        return ORDER_COPY["book"]

    if bad and (bookable or need):
        others = [*bookable, *need]
        return {
            "text": text.fill(
                ORDER_COPY["askIneligible"],
                names=names_text([_fit_name(f) for f in bad]),
                reason=reason_text(bad[0]["reason"]),
                others=names_text([_fit_name(f) for f in others]),
            ),
            "label": book_label(others),
            "playerIds": _fit_ids(bookable),
            "waitlistPlayerIds": _fit_ids(full),
            "requestPlayerIds": _fit_ids(need),
        }
    if not bad and full and not bookable and not need:
        return {
            "text": text.fill(ORDER_COPY["askAllFull"], names=names_text([_fit_name(f) for f in full])),
            "label": ORDER_COPY["joinWaitlist"],
            "playerIds": [],
            "waitlistPlayerIds": _fit_ids(full),
            "requestPlayerIds": [],
        }
    if not bad and full:
        some_dates = [f for f in full if f not in full_everywhere]
        if some_dates:
            copy = text.fill_all(ORDER_COPY["askFullSomeDates"], names=names_text([_fit_name(f) for f in some_dates]))
        else:
            copy = text.fill(
                text.fill_all(ORDER_COPY["askFull"], names=names_text([_fit_name(f) for f in full])),
                others=names_text([_fit_name(f) for f in [*bookable, *need]]),
            )
        return {
            "text": copy,
            "label": book_label([*bookable, *need]),
            "playerIds": _fit_ids(bookable),
            "waitlistPlayerIds": _fit_ids(full),
            "requestPlayerIds": _fit_ids(need),
        }
    if not bad and need and bookable:
        return {
            "text": (
                text.fill(
                    text.fill_all(ORDER_COPY["askNeedsOk"], names=names_text([_fit_name(f) for f in need]), coach=first_name(session.get("providerName", ""))),
                    others=names_text([_fit_name(f) for f in bookable]),
                )
            ),
            "label": ORDER_COPY["book"],
            "playerIds": _fit_ids(bookable),
            "waitlistPlayerIds": [],
            "requestPlayerIds": _fit_ids(need),
        }
    return None


def _already_on_notes(targets: list[SessionView], per_date: list[list[FamilyFit]], players: list[Player]) -> list[str]:
    notes: list[str] = []
    for p in players:
        dates = [targets[i] for i in range(len(targets)) if next(f for f in per_date[i] if f["player"].get("id") == p.get("id"))["status"] == "booked"]
        if dates:
            when = ", ".join(time.format_date_time(d["startsAt"], d["timezone"], {"weekday": None, "hour": None, "minute": None}) for d in dates)
            notes.append(text.fill(ORDER_COPY["alreadyOn"], name=first_name(p.get("displayName", "")), dates=when))
    return notes


def _prices_by_player(
    rows: list[FamilyFit],
    targets: list[SessionView],
    fits_of: Callable[[Player], list[FamilyFit]],
    crowded: set[int],
) -> dict[str, list[int]]:
    prices_by_player: dict[str, list[int]] = {}
    for f in rows:
        fits = fits_of(f["player"])
        if f["status"] in ("ineligible", "needsOk"):
            prices_by_player[f["player"].get("id")] = []
        else:
            prices_by_player[f["player"].get("id")] = [
                targets[i].get("priceCents", 0) for i in range(len(targets)) if fits[i]["status"] in ("ok", "invited") and i not in crowded
            ]
    return prices_by_player


def _once_in(rows: list[FamilyFit], targets: list[SessionView], fits_of: Callable[[Player], list[FamilyFit]]) -> QuoteOnceIn | None:
    need = [f for f in rows if f["status"] == "needsOk"]
    if not need:
        return None
    lines = []
    total = 0
    for f in need:
        fits = fits_of(f["player"])
        cents = sum(targets[i].get("priceCents", 0) for i in range(len(targets)) if fits[i]["status"] in ("ok", "needsOk"))
        lines.append({"label": _fit_name(f), "amountText": format_money(cents)})
        total += cents
    return {"playerIds": _fit_ids(need), "lines": lines, "totalCents": total, "totalText": format_money(total)}


def weekly_snapshot_hash(targets: list[SessionView], per_date: list[list[FamilyFit]]) -> str:
    snap = [
        [s.get("id"), versions.iso(s.get("startsAt")), s.get("priceCents", 0), sorted(settle_date_fits(per_date[i], True).items())]
        for i, s in enumerate(targets)
    ]
    return hashlib.sha256(json.dumps(snap, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:32]


def weekly_snapshot_matches(version: str | None, targets: list[SessionView], per_date: list[list[FamilyFit]]) -> bool:
    want = versions.parse(version) or {}
    return bool(version) and want.get("h") == weekly_snapshot_hash(targets, per_date)


def _quote_with_fits(session: SessionView, players: list[Player], targets: list[SessionView], per_date: list[list[FamilyFit]], weekly: bool) -> QuoteAsk:

    def fits_of(p: Player) -> list[FamilyFit]:
        return [per_date[i][[f["player"].get("id") for f in per_date[i]].index(p.get("id"))] for i in range(len(targets))]

    def status_of(p: Player) -> FamilyFit:
        entries = fits_of(p)
        open_entries = [f for f in entries if f["status"] != "booked"]
        picked = (
            next((f for f in open_entries if f["status"] == "ineligible"), None)
            or next((f for f in open_entries if f["status"] == "needsOk"), None)
            or next((f for f in open_entries if f["status"] == "full"), None)
            or next((f for f in open_entries if f["status"] == "ok"), None)
            or (open_entries[0] if open_entries else entries[0])
        )
        assert picked is not None
        return picked

    rows = [status_of(p) for p in players]
    ok = [f for f in rows if f["status"] == "ok"]
    bad = [f for f in rows if f["status"] == "ineligible"]
    need = [f for f in rows if f["status"] == "needsOk"]
    full = [f for f in rows if f["status"] == "full"]
    full_everywhere = [f for f in full if all(x["status"] in ("full", "booked") for x in fits_of(f["player"]))]
    bookable = [*ok, *[f for f in full if f not in full_everywhere]]
    ask = _build_ask(session, bad, need, full, full_everywhere, bookable)
    notes = _already_on_notes(targets, per_date, players)
    settled = [settle_date_fits(per_date[i], weekly) for i in range(len(targets))]
    crowded = {i for i in range(len(targets)) if weekly and any(f["status"] == "full" for f in per_date[i])}
    prices_by_player = _prices_by_player(rows, targets, fits_of, crowded)
    once_in = _once_in(rows, targets, fits_of)
    return {
        "players": [
            {
                "playerId": f["player"].get("id"),
                "name": f["player"].get("displayName"),
                "status": f["status"],
                "reason": f["reason"],
                "lessons": len(prices_by_player[f["player"].get("id")]),
                "dates": [
                    {
                        "sessionId": targets[i].get("id"),
                        "startsAt": versions.iso(targets[i].get("startsAt")),
                        "status": settled[i].get(f["player"].get("id") or "", "book"),
                        "priceCents": targets[i].get("priceCents", 0),
                        "bookingId": None,
                    }
                    for i in range(len(targets))
                ],
            }
            for f in rows
        ],
        "ask": ask,
        "notes": notes,
        "lessons": len(targets),
        "repeatText": _repeat_label(targets) if weekly else None,
        "pricesByPlayer": prices_by_player,
        "onceIn": once_in,
        "repeatVersion": versions.mint({"h": weekly_snapshot_hash(targets, per_date), "n": len(targets)}) if weekly else None,
    }


async def quote_ask(db: Db, session: SessionView, players: list[Player], repeat: list[SessionView] | None) -> QuoteAsk:
    targets = repeat or [session]
    per_date = await asyncio.gather(*[family_fits(db, s, players) for s in targets])
    out = _quote_with_fits(session, players, targets, list(per_date), repeat is not None)
    rows = await db.query(repo.OPEN_INVITES, [[t.get("id") for t in targets], [p.get("id") for p in players]])
    by = {(r["sessionId"], r["playerId"]): r["id"] for r in rows}
    for p in out["players"]:
        for d in p["dates"]:
            d["bookingId"] = by.get((d["sessionId"], p["playerId"]))
    return out


def _repeat_label(sessions: list[SessionView]) -> str:
    if not sessions:
        return ""
    return text.fill(
        ORDER_COPY["repeatLine"],
        weekday=time.format_date_time(sessions[0]["startsAt"], sessions[0]["timezone"], {"month": None, "day": None, "hour": None, "minute": None}),
        until=time.format_date_time(sessions[-1]["startsAt"], sessions[0]["timezone"], {"weekday": None, "hour": None, "minute": None}),
        n=str(len(sessions)),
    )


def _message_bookings(merged: PlacedFamily, booked: list[Booking]) -> PlacedFamily:
    return {
        "booked": booked,
        "waitlisted": merged["waitlisted"],
        "requested": merged["requested"],
        "orderIds": merged["orderIds"],
        "paymentIds": merged["paymentIds"],
    }


def _family_seats(data: FamilyBooking, actor: Actor, current: SessionView) -> FamilySeats:
    solo = len(data.players) + len(data.waitlist) + len(data.request) == 1
    return FamilySeats(
        session=current,
        book=data.players,
        waitlist=data.waitlist,
        request=data.request,
        booked_by_user_id=actor.get("userId", ""),
        method=data.method,
        version=None if data.until_date else data.version,
        supersedes_request_id=data.supersedes_request_id if solo and not data.until_date else None,
        use_credit=data.use_credit,
        weekly=bool(data.until_date),
    )


async def _place_currents(t: Db, data: FamilyBooking, actor: Actor, currents: list, weekly: bool) -> tuple:
    merged: PlacedFamily = {"booked": [], "waitlisted": [], "requested": [], "orderIds": [], "paymentIds": []}
    for current in currents:
        seats = _family_seats(data, actor, current)
        r = await place_family(t, seats=seats, request_id=data.request_id, day_before=weekly, auto_waitlist=weekly, weekly=weekly)
        await merge_placed(t, current, merged, r)
    if weekly and data.method in ("venmo", "zelle") and data.sent is True:
        by_session = {c.get("id"): c for c in currents}
        provider = currents[0].get("providerId", "") if currents else ""
        reported = await sent_svc.claim_weekly_direct(
            t, merged["booked"], by_session, data.method, data.seen_total_cents, actor.get("userId", ""), provider, data.request_id
        )
    else:
        reported = await sent_svc.claim_direct_bookings(t, merged["booked"], data.method, data.seen_total_cents, data.sent is True)
    return merged, reported


async def book_family(db: Db, actor: Actor, data: FamilyBooking) -> FamilyBooked:
    async with tx() as t:
        lead = await records.lock_session(t, data.session_id)
        await data.can_see(t, lead)
        sessions = await repeat_sessions(t, lead, data.until_date) if data.until_date else [lead]
        if not sessions:
            raise fail.conflict(ORDER_COPY["noDates"], {"reason": "no_dates"})
        await setup_svc.require_can_take_bookings(t, lead.get("providerId", ""), max(s.get("priceCents", 0) for s in sessions))
        weekly = data.until_date is not None
        currents = [lead if s.get("id") == lead.get("id") else await records.lock_session(t, s["id"]) for s in sessions]
        if weekly and data.repeat_version:
            per_date = [await family_fits(t, s, data.players) for s in currents]
            if not weekly_snapshot_matches(data.repeat_version, currents, per_date):
                fresh = _quote_with_fits(lead, data.players, currents, per_date, True)
                raise fail.conflict("A date filled up while you were looking. Here’s the new quote.", {"reason": "version_changed", "quote": fresh})
        merged, reported = await _place_currents(t, data, actor, currents, weekly)
        checkout_booking_id: str | None = None
        per_lesson = is_per_lesson(lead)
        if data.until_date and data.method == "card":
            held = [b for b in merged["booked"] if b.get("status") == "held"]
            pending = await t.query(repo.PENDING_CARD_SETUP, [[b.get("id") for b in merged["booked"]]])
            if per_lesson and held:
                cohort = [b for b in await repeat_card_bookings(t, pending[0]["bookingId"]) if b.get("status") == "held"] if pending else []
                ids = {b.get("id") for b in cohort}
                if len(ids) != len(held) or any(b.get("id") not in ids for b in held):
                    raise fail.conflict(
                        "Finish the booking already on hold before booking these lessons together.",
                        {"reason": "existing_lesson_hold"},
                    )
            if pending:
                checkout_booking_id = pending[0]["bookingId"]
                await t.query(repo.ACCEPT_SERIES, [pending[0]["id"]])
                extra = [p["id"] for p in pending[1:]]
                if extra:
                    await t.query(repo.CANCEL_EXTRA_PAYMENTS, [extra])
        checkout_ids = (
            [checkout_booking_id]
            if per_lesson and checkout_booking_id
            else ([b.get("id") for b in merged["booked"] if b.get("status") == "held"] if per_lesson else [])
        )
        result = {
            "all": merged,
            "sessions": len(sessions),
            "lead": lead,
            "checkoutBookingId": checkout_booking_id,
            "checkoutBookingIds": checkout_ids,
            "reported": reported,
        }
    merged = result["all"]
    lead = result["lead"]
    seen_ids = list(dict.fromkeys(b.get("id") for b in merged["booked"]))
    booked = [await records.require_booking(db, bid) for bid in seen_ids]
    needs_payment: Literal["none", "now", "card"] = "card" if result["checkoutBookingId"] else ("now" if merged["paymentIds"] else "none")
    if result["checkoutBookingId"]:
        checkout_url = await checkout_svc.booking_checkout_url(db, result["checkoutBookingId"])
    elif len(merged["orderIds"]) == 1 and merged["paymentIds"]:
        checkout_url = await orders_svc.booking_order_checkout_url(db, merged["orderIds"][0])
    else:
        held_one = next((b for b in booked if b.get("status") == "held"), None)
        checkout_url = await checkout_svc.booking_checkout_url(db, held_one["id"]) if held_one else None
    first_booking = (booked[:1] or merged["waitlisted"][:1] or merged["requested"][:1])[0]
    for waiting in merged["waitlisted"]:
        waiting["position"] = await cards_svc.wait_position(db, waiting["sessionId"], waiting["id"])
    asked = await move_views.open_change_for_booking(db, first_booking.get("sessionId", ""))
    session_ids = list(dict.fromkeys(b.get("sessionId") for b in [*booked, *merged["waitlisted"], *merged["requested"]] if b.get("sessionId")))
    booked_sessions = [records.booked_session_row(await sched_sessions.require_session(db, sid)) for sid in session_ids]
    return {
        "reported": result["reported"],
        "pendingMoveAsk": {"changeId": asked["id"]} if asked else None,
        "order": await pay_orders.order_summary(db, merged["orderIds"][0]) if len(merged["orderIds"]) == 1 else None,
        "checkoutBookingIds": result["checkoutBookingIds"],
        "booking": first_booking,
        "bookings": booked,
        "sessions": booked_sessions,
        "waitlisted": merged["waitlisted"],
        "requested": merged["requested"],
        "message": family_message(lead, result["sessions"], _message_bookings(merged, booked), needs_payment),
        "checkoutUrl": checkout_url,
        "manageUrl": links.booking_path(first_booking["id"]),
    }
