from __future__ import annotations

import hashlib
import json
from typing import TYPE_CHECKING, Any

from app.core.db import Db
from app.domains.bookings.repo import attendance as repo
from app.domains.bookings.service.confirm_texts import HOW
from app.domains.bookings.service.records import pct
from app.domains.bookings.service.terms import booking_card
from app.domains.payments.service.orders import money_back_for_spots
from app.domains.schedule.service.sessions import require_own_session
from app.shared.fees import back_from_report
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import collection_of, direct_method_or_cash

if TYPE_CHECKING:
    from app.domains.bookings.types import AttendanceFactPlayer, AttendanceFacts, AttendanceIfAbsent


def attendance_version(kind: str, rows: list[list[Any]]) -> str:
    payload = json.dumps({"v": 1, "kind": kind, "rows": sorted(rows)}, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode()).hexdigest()


def _part_received(row: dict[str, Any]) -> int:
    open_cents = row["balanceDueCents"]
    return max(0, row["priceCents"] - open_cents) if open_cents is not None and row["status"] in ("confirmed", "attended") else 0


def if_absent_for(row: dict[str, Any], card_cents: int, card_fee_cents: int) -> AttendanceIfAbsent | None:
    price = row["priceCents"]
    kept = pct(price, row["ruleNoShowFeePct"])
    back = price - kept
    payer = first_name(row["payerName"])
    status = row["paymentStatus"]
    sent = row["sentCents"] or 0
    collection = collection_of(pay_method=row["payMethod"], card_timing=row["cardTiming"])
    if status == "due" and row["sentAt"] is not None and sent > 0:
        claim_back = back_from_report(sent, kept, _part_received(row))
        if claim_back <= 0:
            return None
        return {
            "text": f"{payer} reported {format_money(sent)}. If it arrived, you send {format_money(claim_back)} back.",
            "back": money_back_for_spots(
                [{"priceCents": claim_back, "cardFeeCents": 0, "way": "if_arrived", "method": direct_method_or_cash(row["sentMethod"]), "lessons": 0}]
            ),
        }
    if status == "credit":
        if kept > 0:
            return None
        return {
            "text": f"The lesson goes back to {payer}.",
            "back": money_back_for_spots([{"priceCents": 0, "cardFeeCents": 0, "way": "prepaid", "method": None, "lessons": 1}]),
        }
    if status in ("paid", "disputed") or (collection == "card_now" and status in ("due", "failed", "charging") and card_cents > 0):
        card_back = min(back, card_cents)
        if card_back <= 0:
            return None
        fee_back = card_fee_cents if card_back == price else 0
        return {
            "text": f"{format_money(card_back + fee_back)} goes back to {payer}’s card.",
            "back": money_back_for_spots([{"priceCents": card_back, "cardFeeCents": fee_back, "way": "card", "method": None, "lessons": 0}]),
        }
    if status == "paid_external":
        if back <= 0:
            return None
        method = direct_method_or_cash(row["payMethod"])
        return {
            "text": f"You send {format_money(back)} back {HOW.get(method, 'in cash')}.",
            "back": money_back_for_spots([{"priceCents": back, "cardFeeCents": 0, "way": "coach_sends", "method": method, "lessons": 0}]),
        }
    if status in ("due", "failed", "charging"):
        if collection == "card_after":
            if back <= 0:
                return None
            text = f"{payer}’s card isn’t charged." if back == price else f"{format_money(kept)} stays on {payer}’s bill."
            way = "not_charged"
            off = back
        else:
            off = price + (row.get("feeShareCents") or 0) if row["payMethod"] == "card" else back
            if off <= 0:
                return None
            text = f"{format_money(off)} comes off {payer}’s bill."
            way = "off_bill"
        return {
            "text": text,
            "back": money_back_for_spots([{"priceCents": off, "cardFeeCents": 0, "way": way, "method": None, "lessons": 0}]),
        }
    return None


def _came(status: str) -> bool | None:
    if status == "attended":
        return True
    if status == "no_show":
        return False
    return None


def _version_row(r: Any) -> list[Any]:
    return [
        r["bookingId"],
        r["status"],
        r["paymentStatus"],
        r["priceCents"],
        r["sentCents"] or 0,
        1 if r["sentAt"] else 0,
        r["balanceDueCents"] or 0,
        r["ruleNoShowFeePct"],
    ]


def _fact_player(r: Any, card_cents: int, card_fee_cents: int) -> AttendanceFactPlayer:
    return {
        "playerId": r["playerId"],
        "bookingId": r["bookingId"],
        "name": r["playerName"],
        "photoUrl": r["photoUrl"],
        "came": _came(r["status"]),
        "ifAbsent": if_absent_for(r, card_cents, card_fee_cents),
    }


async def session_attendance_facts(t: Db, provider_id: str, session_id: str) -> AttendanceFacts:
    await require_own_session(t, provider_id, session_id)
    rows = await t.query(repo.ATTENDANCE_ROSTER, [session_id, provider_id])
    players: list[AttendanceFactPlayer] = []
    for r in rows:
        card = await booking_card(t, r["bookingId"])
        players.append(_fact_player(r, card["cardCents"], card["cardFeeCents"]))
    return {"version": attendance_version("session", [_version_row(r) for r in rows]), "players": players}


async def session_attendance_many(t: Db, provider_id: str, session_ids: list[str]) -> dict[str, AttendanceFacts]:
    if not session_ids:
        return {}
    rows = await t.query(repo.ATTENDANCE_ROSTER_MANY, [session_ids, provider_id])
    cards = {c["bookingId"]: c for c in await t.query(repo.BOOKING_CARD_MANY, [[r["bookingId"] for r in rows]])} if rows else {}
    out: dict[str, AttendanceFacts] = {}
    for sid in session_ids:
        mine = [r for r in rows if r["sessionId"] == sid]
        players = []
        for r in mine:
            card = cards.get(r["bookingId"]) or {"cardCents": 0, "cardFeeCents": 0}
            players.append(_fact_player(r, card["cardCents"], card["cardFeeCents"]))
        out[sid] = {"version": attendance_version("session", [_version_row(r) for r in mine]), "players": players}
    return out


async def day_attendance_facts(t: Db, event_id: str, day_id: str) -> AttendanceFacts:
    rows = await t.query(repo.DAY_ROSTER, [event_id, day_id])
    players: list[AttendanceFactPlayer] = []
    for r in rows:
        mark = r["mark"]
        players.append(
            {
                "playerId": r["playerId"],
                "bookingId": r["registrationId"],
                "name": r["playerName"],
                "photoUrl": r["photoUrl"],
                "came": True if mark == "present" else (False if mark == "absent" else None),
                "ifAbsent": None,
            }
        )
    version_rows = [[r["registrationId"], r["status"], r["paymentStatus"], r["mark"] or ""] for r in rows]
    return {"version": attendance_version("day", version_rows), "players": players}
