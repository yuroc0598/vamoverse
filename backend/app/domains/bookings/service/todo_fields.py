from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db
from app.domains.bookings.repo import todo_fields as repo
from app.domains.bookings.service import session_attendance as attendance_svc
from app.domains.bookings.service.todo_cards import attendance_fields, bill_fields, bill_members, join_fields, lesson_fields, move_fields, offer_fields

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import TodoFieldItem, TodoFields


async def todo_fields(db: Db, actor: Actor, items: list[TodoFieldItem]) -> list[TodoFields]:
    if not items:
        return []
    session_ids: list[str] = []
    booking_ids: list[str] = []
    reg_ids: list[str] = []
    user_ids: list[str] = []
    attendance_ids: list[str] = []
    for item in items:
        card = item["card"]
        kind = item["cardKind"]
        if kind == "join":
            sid = (card.get("klass") or {}).get("sessionId")
            if sid:
                session_ids.append(sid)
        elif kind == "offer":
            if card.get("sessionId"):
                session_ids.append(card["sessionId"])
        elif kind == "attendance":
            if card.get("sessionId"):
                session_ids.append(card["sessionId"])
                attendance_ids.append(card["sessionId"])
        elif kind == "lesson":
            bid = (card.get("invite") or {}).get("bookingId")
            if bid:
                booking_ids.append(bid)
        elif kind == "bill":
            for scope, mid, _member in bill_members(card):
                if scope == "booking":
                    booking_ids.append(mid)
                elif scope == "registration":
                    reg_ids.append(mid)
                else:
                    booking_ids.append(mid)
                    reg_ids.append(mid)
            member = card.get("member") or {}
            if member.get("counterpartUserId"):
                user_ids.append(member["counterpartUserId"])
    mine = {r["id"] for r in await db.query(repo.ACTOR_PLAYERS, [actor["userId"]])}
    sessions = {r["id"]: r for r in await db.query(repo.SESSION_FACTS, [list(dict.fromkeys(session_ids))])} if session_ids else {}
    bookings = {r["id"]: r for r in await db.query(repo.BOOKING_FACTS, [list(dict.fromkeys(booking_ids))])} if booking_ids else {}
    regs = {r["id"]: r for r in await db.query(repo.REG_FACTS, [list(dict.fromkeys(reg_ids))])} if reg_ids else {}
    users = {r["id"]: r for r in await db.query(repo.USER_FACTS, [list(dict.fromkeys(user_ids))])} if user_ids else {}
    found = {s["sessionId"]: s for s in await attendance_svc.session_attendance(db, list(dict.fromkeys(attendance_ids)))} if attendance_ids else {}
    now_ms = clock.ms(clock.business_now())
    out: list[TodoFields] = []
    for item in items:
        card = item["card"]
        kind = item["cardKind"]
        if kind == "move":
            out.append(move_fields(card, mine, now_ms))
        elif kind == "join":
            out.append(join_fields(card, sessions, now_ms))
        elif kind == "lesson":
            out.append(lesson_fields(card, bookings, now_ms))
        elif kind == "offer":
            out.append(offer_fields(card, sessions, now_ms))
        elif kind == "attendance":
            sid = card.get("sessionId")
            out.append(attendance_fields(card, found.get(sid if isinstance(sid, str) else ""), sessions))
        elif kind == "bill":
            out.append(bill_fields(card, bookings, regs, users, now_ms))
        else:
            raise ValueError(kind)
    return out
