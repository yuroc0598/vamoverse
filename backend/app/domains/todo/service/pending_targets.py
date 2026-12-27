from __future__ import annotations

from typing import Any, cast

from app.core.db import Db, maybe_one
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.bookings.repo import sent as sent_repo
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.move_cards import get_move_cards
from app.domains.calendar.types import TodoCardX
from app.domains.events.repo import checkout as events_checkout_repo
from app.domains.events.service.links import registration_path
from app.domains.todo.repo import todo_completion as repo
from app.domains.todo.service import move_items
from app.domains.todo.service.card_parts import ActionData, T, invite_context, invite_text, invite_title, open_, person, run, what_text, when
from app.shared import time as time_
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import CLAIMS_COPY, PAY_METHOD_LABELS, TODO_THREAD_COPY


async def invite_row(t: Db, booking_id: str) -> Any:
    return await maybe_one(t, repo.INVITE_END_BOOKING, [booking_id])


def decline_action(booking_id: str, series: bool = False) -> Any:
    body: dict[str, Any] = {"bookingId": booking_id}
    if series:
        body["allInSeries"] = True
    return run("decline", T["decline"], "bookings.declineInvite", body, "secondary")


async def single_invite_card(t: Db, booking_id: str, with_decline: bool) -> TodoCardX | None:
    row = await invite_row(t, booking_id)
    if row is None:
        return None
    coach = row["coachName"] or ""
    kid = first_name(row["playerName"] or "")
    who = T["you"] if row["self"] else kid
    day = when(row["startsAt"], row["timezone"])
    title, context, text = invite_text(coach, who, row["title"], day)
    actions: list[Any] = [open_("accept", T["accept"], f"/b/{booking_id}")]
    if with_decline:
        actions.append(decline_action(booking_id))
    return {
        "id": f"invite:{booking_id}",
        "kind": "invite",
        "badge": True,
        "path": f"/b/{booking_id}",
        "person": person(coach, None),
        "r6": {"title": title, "context": context},
        "text": text,
        "actions": actions,
    }


async def series_invite_card(t: Db, booking_id: str, member_ids: list[str], with_decline: bool) -> TodoCardX | None:
    row = await invite_row(t, booking_id)
    if row is None:
        return None
    coach = row["coachName"] or ""
    kid = first_name(row["playerName"] or "")
    who = T["you"] if row["self"] else kid
    [player] = await t.query(repo.BOOKING_PLAYER, [booking_id])
    offering = await maybe_one(t, repo.BOOKING_OFFERING, [booking_id])
    if offering is None or not player["playerId"]:
        return None
    oid, pid = offering["offeringId"], player["playerId"]
    starts = await t.query(repo.SERIES_STARTS, [member_ids])
    day0 = min((r["startsAt"] for r in starts), default=row["startsAt"])
    date = time_.format_date_time(day0, row["timezone"], {"weekday": None, "hour": None, "minute": None})
    return {
        "id": f"invite_series:{oid}:{pid}",
        "kind": "invite_series",
        "badge": True,
        "path": f"/b/{member_ids[0]}",
        "person": person(coach, None),
        "r6": {
            "title": invite_title(row["title"], who),
            "context": invite_context(coach, who, f"{len(member_ids)} lessons · from {date}"),
        },
        "text": "",
        "actions": [decline_action(member_ids[0], True)] if with_decline else [],
    }


async def pay_card(t: Db, booking_id: str | None, registration_id: str | None, amount_cents: int, action: Any | None) -> TodoCardX | None:
    if booking_id is not None:
        row = await invite_row(t, booking_id)
        if row is None:
            return None
        coach, title, day = row["coachName"] or "", row["title"], when(row["startsAt"], row["timezone"])
        item_id, path = f"pay:{booking_id}", booking_path(booking_id)
    else:
        assert registration_id is not None
        row = await maybe_one(t, repo.INVITE_END_REG, [registration_id])
        if row is None:
            return None
        coach, title, day = row["coachName"] or "", row["title"], row["title"]
        item_id, path = f"pay:{registration_id}", registration_path(registration_id)
    amount = format_money(amount_cents)
    text = fill(T["payTo"], coach=first_name(coach), amount=amount, what=title)
    return {
        "id": item_id,
        "kind": "pay",
        "badge": True,
        "path": path,
        "person": person(coach, None),
        "r6": {"title": fill(TODO_THREAD_COPY["pay"], what=title), "context": f"{amount} due · {day}"},
        "text": text,
        "actions": [action] if action else [],
    }


def paid_action(kind: str, target_id: str) -> Any:
    key: ActionData
    if kind == "order":
        key = {"orderId": target_id}
        return run("iPaid", "I paid", "orders.markSent", key, "secondary")
    if kind == "registration":
        key = {"registrationId": target_id}
        return run("iPaid", "I paid", "events.markSent", key, "secondary")
    key = {"bookingId": target_id}
    return run("iPaid", "I paid", "bookings.markSent", key, "secondary")


async def offer_card(t: Db, booking_id: str) -> TodoCardX | None:
    row = await invite_row(t, booking_id)
    if row is None:
        return None
    day = when(row["startsAt"], row["timezone"])
    return {
        "id": f"offer:{booking_id}",
        "kind": "offer",
        "badge": True,
        "path": f"/b/{booking_id}",
        "person": person(row["coachName"] or "", None),
        "r6": {"title": fill(TODO_THREAD_COPY["offer"], title=row["title"]), "context": day},
        "text": fill(T["offered"], title=row["title"], when=day),
        "actions": [],
    }


async def event_card(t: Db, registration_id: str, kind: str, with_decline: bool) -> TodoCardX | None:
    row = await maybe_one(t, repo.INVITE_END_REG, [registration_id])
    if row is None:
        return None
    coach = row["coachName"] or ""
    kid = first_name(row["playerName"] or "")
    who = T["you"] if row["self"] else kid
    path = f"/e/{row['eventId']}?option={row['optionId']}"
    actions: list[Any] = []
    if with_decline:
        actions.append(run("decline", T["decline"], "events.declineInvite", {"registrationId": registration_id}, "secondary"))
    return {
        "id": f"{kind}:{registration_id}",
        "kind": kind,
        "badge": True,
        "path": path,
        "person": person(coach, None),
        "r6": {
            "title": invite_title(row["title"], who),
            "context": invite_context(coach, who, row["title"]),
            "eventTitle": row["title"],
        },
        "text": "",
        "actions": actions,
    }


async def move_request_cards(t: Db, actor: Actor, change_ids: list[str]) -> list[TodoCardX]:
    from app.domains.todo.service.move_items import ANSWER_SHEET, move_day

    out: list[TodoCardX] = []
    for card in (await get_move_cards(t, change_ids, actor["userId"])).values():
        dates = card["dates"]
        first = dates[0] if dates else None
        timezone = first["timezone"] if first else "America/Los_Angeles"
        time_changed = any("time" in (d.get("changes") or []) for d in dates)
        place_changed = any("place" in (d.get("changes") or []) for d in dates)
        what = "the time and place" if time_changed and place_changed else ("the place" if place_changed else "the time")
        pending = [p for p in card["players"] if "answer" in p["allowed"]]
        out.append(
            {
                "id": f"move_request:{card['changeId']}",
                "kind": "move_request",
                "badge": True,
                "path": ANSWER_SHEET.format(change_id=card["changeId"]),
                "person": person(card["askedByName"], None),
                "r6": {
                    "title": first["title"] if first else "Lesson",
                    "context": time_.format_date_time(first["new"]["startsAt"], timezone) if first else "",
                    "group": "reply",
                    "dueAt": card["answerBy"],
                    "change": card,
                    "days": [move_day(d) for d in dates],
                    "sessionKind": first["kind"] if first else None,
                    "people": [{"playerId": p["playerId"], "name": p["name"]} for p in pending],
                    "reason": card["reason"],
                    "note": card["note"],
                },
                "text": f"{first_name(card['askedByName'])} asks to change {what}.",
                "actions": [],
            }
        )
    return out


async def move_ok_card(t: Db, actor: Actor, booking_id: str) -> TodoCardX | None:
    from app.domains.todo.service.todo_list import moved_card
    from app.domains.todo.types import TodoBooking

    row = await maybe_one(t, repo.PENDING_MOVE_ROW, [booking_id])
    if row is None:
        return None
    change = (await move_items.move_now_cards(t, actor, [booking_id])).get(booking_id)
    return moved_card(cast(TodoBooking, dict(row)), f"/b/{booking_id}", change)


async def attendance_card(t: Db, session_id: str) -> TodoCardX | None:
    from app.domains.todo.service.coach_cards import ended_card

    row = await maybe_one(t, repo.PENDING_SESSION, [session_id])
    if row is None:
        return None
    return ended_card(
        {
            "id": session_id,
            "title": row["title"],
            "startsAt": row["startsAt"],
            "endsAt": row["endsAt"],
            "timezone": row["timezone"],
            "kind": row["kind"],
            "place": row["place"],
        }
    )


async def request_card(t: Db, booking_id: str) -> TodoCardX | None:
    row = await invite_row(t, booking_id)
    if row is None:
        return None
    day = when(row["startsAt"], row["timezone"])
    name = row["playerName"] or ""
    return {
        "id": f"request:{booking_id}",
        "kind": "join_request",
        "badge": True,
        "path": f"/sessions/{row['sessionId']}",
        "person": person(name, None),
        "r6": {"title": fill(TODO_THREAD_COPY["request"], name=name, title=row["title"]), "context": day},
        "text": fill(T["request"], name=name, title=row["title"], when=day),
        "actions": [],
    }


async def waiting_card(t: Db, booking_id: str) -> TodoCardX | None:
    card = await request_card(t, booking_id)
    if card is None:
        return None
    card["id"] = f"waiting:{booking_id}"
    card["kind"] = "waiting"
    card["actions"] = [run("admit", T["letIn"], "bookings.admit", {"bookingId": booking_id}, "primary")]
    return card


async def check_card(t: Db, check_id: str, got: Any) -> TodoCardX | None:
    rows = await t.query(repo.CHECK_BY_ID, [check_id])
    row = rows[0] if rows else None
    if row is None:
        return None
    payer = first_name(row["payerName"] or "")
    amount = format_money(row["claimCents"] or 0)
    text = fill(
        CLAIMS_COPY["question"],
        payer=payer,
        amount=amount,
        method=PAY_METHOD_LABELS[row["method"]],
        what=what_text(row["title"], row.get("startsAt"), row["timezone"], row["playerName"], row["payerName"]),
    )
    return {
        "id": f"check:{check_id}",
        "kind": "claim_check",
        "badge": True,
        "path": "/money",
        "person": person(payer, None),
        "r6": {"title": fill(TODO_THREAD_COPY["check"], payer=payer), "context": text},
        "text": text,
        "actions": [run("yes", T["gotIt"], "money.claimAnswer", {"checkId": check_id, "got": got})],
    }


async def claim_card(t: Db, order_id: str | None, booking_id: str | None, registration_id: str | None) -> TodoCardX | None:
    key: ActionData
    if order_id is not None:
        booking_ids = [m["id"] for m in await t.query(sent_repo.ORDER_MEMBERS, [order_id])]
        registration_ids = [m["id"] for m in await t.query(events_checkout_repo.ORDER_REGS_LOCKED, [order_id])]
        ref, cmd = order_id, "orders"
        key = {"orderId": order_id}
    elif booking_id is not None:
        booking_ids, registration_ids, ref, cmd = [booking_id], [], booking_id, "bookings"
        key = {"bookingId": booking_id}
    else:
        assert registration_id is not None
        booking_ids, registration_ids, ref, cmd = [], [registration_id], registration_id, "events"
        key = {"registrationId": registration_id}
    cents = 0
    payer = ""
    if booking_ids:
        for r in await t.query(repo.PAID_AMOUNTS_BOOKINGS, [booking_ids]):
            cents += r["sentCents"] or r["priceCents"] or 0
            payer = payer or first_name((await maybe_one(t, repo.PAYER_NAME_OF, [r["payerId"]]) or {}).get("name") or "")
    if registration_ids:
        for r in await t.query(repo.PAID_AMOUNTS_REGS, [registration_ids]):
            cents += r["sentCents"] or r["priceCents"] or 0
            payer = payer or first_name((await maybe_one(t, repo.PAYER_NAME_OF, [r["payerId"]]) or {}).get("name") or "")
    amount = format_money(cents)
    text = f"Check {payer}’s {amount}."
    return {
        "id": f"claim:{ref}",
        "kind": "claim",
        "badge": True,
        "path": "/money",
        "person": person(payer, None),
        "r6": {"title": text, "context": text},
        "text": text,
        "actions": [run("yes", T["gotIt"], f"{cmd}.markPaid", key, "primary")],
    }


async def expand_order(t: Db, order_id: str) -> tuple[list[str], list[str]]:
    booking_ids = [m["id"] for m in await t.query(sent_repo.ORDER_MEMBERS, [order_id])]
    registration_ids = [m["id"] for m in await t.query(events_checkout_repo.ORDER_REGS_LOCKED, [order_id])]
    return booking_ids, registration_ids


async def lesson_card(t: Db, request_id: str, name: str) -> TodoCardX | None:
    from app.domains.todo.repo.todo_list import LESSON_REQUEST_FACTS
    from app.domains.todo.service.lesson_items import _lesson_action
    from app.domains.todo.service.lesson_outcomes import COACH_PATH, FAMILY_PATH, lesson_title

    facts = await maybe_one(t, LESSON_REQUEST_FACTS, [request_id])
    if facts is None:
        return None
    side = "family" if name == "lesson.taken_back" else "coach"
    asker = first_name(facts["asker"] or "")
    coach = first_name(facts["coach"] or "")
    kid = first_name(facts["player"] or "") if facts["guardianUserId"] else None
    title = lesson_title(side, asker, facts["kind"], kid, coach)
    made = {"kind": facts["kind"], "asker": asker, "coach": coach, "kid": kid}
    return {
        "id": f"lesson:{request_id}",
        "kind": "lesson_request",
        "badge": True,
        "path": FAMILY_PATH if side == "family" else COACH_PATH,
        "person": person(asker, None),
        "r6": {"title": title, "context": "", "lessonFacts": made},
        "text": title,
        "actions": [_lesson_action("answer", "Answer", name, request_id, "", "primary")],
    }


async def marked_session_id(t: Db, data: dict[str, Any]) -> str | None:
    if isinstance(data.get("sessionId"), str):
        return data["sessionId"]
    if isinstance(data.get("bookingId"), str):
        found = await maybe_one(t, repo.BOOKING_SESSION, [data["bookingId"]])
        return found["sessionId"] if found else None
    return None
