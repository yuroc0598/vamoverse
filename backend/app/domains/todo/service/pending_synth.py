from __future__ import annotations

from typing import Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.accounts.types import Actor
from app.domains.bookings.repo import invites as invites_repo
from app.domains.bookings.service.move_cards import get_move_cards
from app.domains.calendar.types import TodoCardX
from app.domains.todo.repo import todo_completion as repo
from app.domains.todo.service import move_items
from app.domains.todo.service import pending_targets as targets


async def _sent_cards(t: Db, data: dict[str, Any]) -> list[TodoCardX]:
    out: list[TodoCardX] = []
    bid = data.get("bookingId") if isinstance(data.get("bookingId"), str) else None
    rid = data.get("registrationId") if isinstance(data.get("registrationId"), str) else None
    if isinstance(data.get("orderId"), str):
        booking_ids, registration_ids = await targets.expand_order(t, data["orderId"])
        for member in booking_ids:
            [r] = await t.query(repo.PAID_AMOUNTS_BOOKINGS, [[member]])
            card = await targets.pay_card(t, member, None, r["sentCents"] or r["priceCents"] or 0, targets.paid_action("order", data["orderId"]))
            if card is not None:
                out.append(card)
        for member in registration_ids:
            [r] = await t.query(repo.PAID_AMOUNTS_REGS, [[member]])
            card = await targets.pay_card(t, None, member, r["sentCents"] or r["priceCents"] or 0, targets.paid_action("order", data["orderId"]))
            if card is not None:
                out.append(card)
    elif bid is not None:
        [r] = await t.query(repo.PAID_AMOUNTS_BOOKINGS, [[bid]])
        card = await targets.pay_card(t, bid, None, r["sentCents"] or r["priceCents"] or 0, targets.paid_action("booking", bid))
        if card is not None:
            out.append(card)
    elif rid is not None:
        [r] = await t.query(repo.PAID_AMOUNTS_REGS, [[rid]])
        card = await targets.pay_card(t, None, rid, r["sentCents"] or r["priceCents"] or 0, targets.paid_action("registration", rid))
        if card is not None:
            out.append(card)
    return out


async def _settle_cards(t: Db, data: dict[str, Any]) -> list[TodoCardX]:
    out: list[TodoCardX] = []
    charged = data.get("chargedCents") or {}
    invited = set(data.get("invitedBids") or [])
    offered = set(data.get("offeredBids") or [])
    for member in data.get("bookingIds") or []:
        if member in invited:
            group = (data.get("seriesOf") or {}).get(member)
            card = await targets.series_invite_card(t, member, group, False) if group else await targets.single_invite_card(t, member, False)
        elif member in offered:
            card = await targets.offer_card(t, member)
        else:
            card = await targets.pay_card(t, member, None, charged.get(member, 0), None)
        if card is not None:
            out.append(card)
    for member in data.get("registrationIds") or []:
        if member in set(data.get("invitedRids") or []):
            card = await targets.event_card(t, member, "event_invite", False)
        elif member in set(data.get("offeredRids") or []):
            card = await targets.event_card(t, member, "offer", False)
        else:
            card = await targets.pay_card(t, None, member, charged.get(member, 0), None)
        if card is not None:
            out.append(card)
    return out


async def synth_cards(t: Db, actor: Actor, name: str, data: dict[str, Any]) -> list[TodoCardX]:
    out: list[TodoCardX] = []

    async def add(card: TodoCardX | None) -> None:
        if card is not None:
            out.append(card)

    bid = data.get("bookingId") if isinstance(data.get("bookingId"), str) else None
    rid = data.get("registrationId") if isinstance(data.get("registrationId"), str) else None
    if name in ("bookings.acceptInvite", "bookings.declineInvite"):
        assert bid is not None
        with_decline = name == "bookings.declineInvite"
        if data.get("allInSeries"):
            ids = list(data.get("seriesIds") or [bid])
            await add(await targets.series_invite_card(t, bid, ids, with_decline))
        else:
            await add(await targets.single_invite_card(t, bid, with_decline))
    elif name == "bookings.moveAnswer" and bid is not None:
        await add(await targets.move_ok_card(t, actor, bid))
    elif name == "moves.okPlayers" and isinstance(data.get("changeId"), str):
        out.extend(await targets.move_request_cards(t, actor, [data["changeId"]]))
    elif name == "moves.answer":
        cids: list[str] = []
        if isinstance(data.get("changeId"), str):
            cids = [data["changeId"]]
        elif isinstance(data.get("changeIds"), list):
            cids = [c for c in data["changeIds"] if isinstance(c, str)]
        if cids:
            out.extend(await targets.move_request_cards(t, actor, cids))
    elif name == "moves.coachAnswer" and isinstance(data.get("changeId"), str):
        for card in (await get_move_cards(t, [data["changeId"]], actor["userId"])).values():
            out.append(move_items.ask_card(card))
    elif name in ("attendance.everyoneCame", "attendance.marked") and isinstance(data.get("sessionId"), str):
        await add(await targets.attendance_card(t, data["sessionId"]))
    elif name in ("bookings.approve", "join.accept", "join.decline", "join.waitlisted", "bookings.decline") and bid is not None:
        await add(await targets.request_card(t, bid))
    elif name in ("lesson.waitlisted", "lesson.declined", "lesson.removed", "lesson.taken_back") and isinstance(data.get("requestId"), str):
        await add(await targets.lesson_card(t, data["requestId"], name))
    elif name == "bookings.admit" and bid is not None:
        await add(await targets.waiting_card(t, bid))
    elif name == "money.claimAnswer" and isinstance(data.get("checkId"), str):
        await add(await targets.check_card(t, data["checkId"], data.get("got")))
    elif name in ("bookings.markPaid", "events.markPaid", "orders.markPaid"):
        await add(await targets.claim_card(t, data.get("orderId") if isinstance(data.get("orderId"), str) else None, bid, rid))
    elif name in ("bookings.markSent", "events.markSent", "orders.markSent"):
        out.extend(await _sent_cards(t, data))
    elif name == "money.cardPaid":
        out.extend(await _settle_cards(t, data))
    elif name == "events.declineInvite" and rid is not None:
        await add(await targets.event_card(t, rid, "event_invite", True))
    elif name == "events.register":
        reg_id = data.get("regId") if isinstance(data.get("regId"), str) else None
        was = data.get("regWas")
        if reg_id is not None and was == "invited":
            await add(await targets.event_card(t, reg_id, "event_invite", False))
        elif reg_id is not None and was == "offered":
            await add(await targets.event_card(t, reg_id, "offer", False))
    return out


async def capture_prestate(t: Db, name: str, data: dict[str, Any]) -> dict[str, Any]:
    bid = data.get("bookingId") if isinstance(data.get("bookingId"), str) else None
    if name == "attendance.marked" and bid is not None:
        found = await maybe_one(t, repo.BOOKING_SESSION, [bid])
        return {"sessionId": found["sessionId"]} if found else {}
    if name in ("bookings.acceptInvite", "bookings.declineInvite") and bid is not None and data.get("allInSeries"):
        [player] = await t.query(repo.BOOKING_PLAYER, [bid])
        offering = await maybe_one(t, repo.BOOKING_OFFERING, [bid])
        if offering is not None and player["playerId"]:
            rows = await t.query(invites_repo.SERIES_IDS, [offering["offeringId"], player["playerId"], clock.business_now()])
            return {"seriesIds": [r["id"] for r in rows]}
        return {}
    if name == "moves.answer" and bid is not None and not isinstance(data.get("changeId"), str):
        rows = await t.query(repo.PENDING_SESSION_CHANGES, [bid])
        return {"changeIds": [r["changeId"] for r in rows]}
    if name == "events.register":
        triple = [data.get("eventId"), data.get("optionId"), data.get("playerId")]
        if all(isinstance(v, str) for v in triple):
            row = await maybe_one(t, repo.PENDING_REG_BY_TRIPLE, triple)
            if row is not None:
                return {"regId": row["id"], "regWas": row["status"]}
        return {}
    return {}
