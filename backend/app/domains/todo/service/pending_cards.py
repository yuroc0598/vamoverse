from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from datetime import datetime
from typing import Any

from app.core import clock
from app.core import json as codec
from app.core.db import Db, tx
from app.core.ids import new_id
from app.core.log import logger
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.bookings.repo import sent as sent_repo
from app.domains.calendar.types import TodoCardX
from app.domains.events.repo import checkout as events_checkout_repo
from app.domains.todo.repo import todo_completion as repo
from app.domains.todo.repo import todo_thread as thread_repo
from app.domains.todo.service import pending_synth
from app.domains.todo.service.card_parts import ActionData
from app.domains.todo.service.lesson_outcomes import LESSON_NAMES, settle_lesson_done
from app.domains.todo.service.move_done import cant_make_it_outcome, move_ask_done_payloads, move_done_payloads
from app.domains.todo.service.move_words import confirmed_text
from app.domains.todo.service.pending_targets import marked_session_id
from app.domains.todo.types import TimedRow
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time_base import parse
from app.shared.wording import TODO_THREAD_COPY

STORED_INSTANT = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z")
IGNORED_INPUT_KEYS = frozenset({"method", "seenCents", "shown", "ledgerSnapshot", "token", "allInSeries", "version", "answers"})


def _strict_equal(left: Any, right: Any) -> bool:
    if isinstance(left, bool) or isinstance(right, bool):
        return left is right
    if isinstance(left, (int, float)) and isinstance(right, (int, float)):
        return left == right
    return type(left) is type(right) and left == right


def same_input(action: ActionData | None, executed: dict[str, Any]) -> bool:
    if not action:
        return False
    keys = [k for k in action if k not in IGNORED_INPUT_KEYS]
    return len(keys) > 0 and all(k in executed and _strict_equal(action[k], executed[k]) for k in keys)


_AMOUNT_RE = re.compile(r"\$[\d,]+(?:\.\d{2})?", re.ASCII)


def amount_in(card: TodoCardX) -> str | None:
    m = _AMOUNT_RE.search(f"{card['r6']['title']} {card['text']}")
    return m.group(0) if m else None


def payer_of(card: TodoCardX) -> str:
    person = card.get("person")
    return person["name"] if person and person.get("name") else ""


def card_paid_outcome(data: dict[str, Any], card: TodoCardX) -> str | None:
    bookings = set(data.get("bookingIds") or [])
    registrations = set(data.get("registrationIds") or [])
    charged = data.get("chargedCents") or {}
    if card["kind"] == "invite_series" and card["id"].startswith("invite_series:"):
        total = sum(charged.get(bid, 0) for bid in bookings)
        coach = first_name((card.get("person") or {}).get("name") or "") or "your coach"
        if total > 0:
            return f"Paid {coach} {format_money(total)}"
        return fill(TODO_THREAD_COPY["acceptedInvite"], coach=coach)
    booking_path = next((f"/b/{bid}" for bid in bookings if card["path"] == f"/b/{bid}"), None)
    if card["kind"] == "invite" and booking_path is not None:
        bid = booking_path[3:]
        coach = first_name((card.get("person") or {}).get("name") or "") or "your coach"
        if charged.get(bid, 0) > 0:
            return f"Paid {coach} {format_money(charged[bid])}"
        return "You accepted"
    if card["kind"] == "pay" and (card["id"] in {f"pay:{bid}" for bid in bookings} or card["id"] in {f"pay:{rid}" for rid in registrations}):
        amount = amount_in(card)
        coach = first_name((card.get("person") or {}).get("name") or "") or "your coach"
        return f"Paid {coach} {amount}" if amount else "Paid."
    if card["kind"] == "offer" and (card["id"] in {f"offer:{bid}" for bid in bookings} or card["id"] in {f"offer:{rid}" for rid in registrations}):
        return "Took the spot"
    if card["kind"] == "event_invite" and card["id"] in {f"event_invite:{rid}" for rid in registrations}:
        return f"Signed up for {(card.get('r6') or {}).get('eventTitle') or (card.get('r6') or {}).get('context') or 'the camp'}."
    return None


def outcome_for(name: str, data: dict[str, Any], card: TodoCardX) -> str | None:
    booking_path = f"/b/{data['bookingId']}" if isinstance(data.get("bookingId"), str) else None
    if name == "bookings.acceptInvite":
        if (card["kind"] == "invite" or card["kind"] == "invite_series") and card["path"] == booking_path:
            return fill(TODO_THREAD_COPY["acceptedInvite"], coach=first_name((card.get("person") or {}).get("name") or "") or "your coach")
        return None
    if name == "money.cardPaid":
        return card_paid_outcome(data, card)
    action = next((a for a in card["actions"] if a["command"] == name and same_input(a["input"], data)), None)
    if not action:
        if name == "moves.answer" and card["kind"] == "move_ok":
            return TODO_THREAD_COPY["confirmedMove"]
        if name == "moves.cantMakeIt" and card["kind"] == "move_ok":
            return cant_make_it_outcome(data, card)
        if name == "events.register" and card["kind"] in ("event_invite", "offer"):
            title = (card.get("r6") or {}).get("eventTitle") or (card.get("r6") or {}).get("context") or "the camp"
            return f"Signed up for {title}." if card["kind"] == "event_invite" else "Took the spot"
        if card["kind"] == "join_request":
            from app.domains.todo.service.join_items import join_fallback_outcome

            return join_fallback_outcome(name, card)
        return None
    if name == "bookings.declineInvite":
        return fill(TODO_THREAD_COPY["declinedInvite"], coach=first_name((card.get("person") or {}).get("name") or "") or "your coach")
    if name == "bookings.moveAnswer":
        return TODO_THREAD_COPY["confirmedMove"]
    if name == "moves.okPlayers":
        return confirmed_text(card)
    if name in ("bookings.markSent", "events.markSent", "orders.markSent"):
        amount = amount_in(card)
        coach = first_name((card.get("person") or {}).get("name") or "") or "your coach"
        return f"Reported {amount} sent · waiting for {coach}" if amount else "Reported sent."
    if name == "events.declineInvite":
        return fill(TODO_THREAD_COPY["declinedInvite"], coach=first_name((card.get("person") or {}).get("name") or "") or "your coach")
    if name == "money.claimAnswer" or name.endswith(".markPaid"):
        amount = amount_in(card)
        payer = first_name(payer_of(card) or "") or "them"
        if amount:
            return fill(TODO_THREAD_COPY["confirmedPayment"], amount=amount, payer=payer)
        return fill(TODO_THREAD_COPY["confirmedPaymentNoAmount"], payer=payer)
    if name in ("bookings.approve", "bookings.admit", "events.admit"):
        return fill(TODO_THREAD_COPY["letIn"], name=first_name((card.get("person") or {}).get("name") or "") or "them")
    if name == "join.waitlisted":
        from app.domains.todo.service.join_items import WAITLISTED_OUTCOME as WAITLISTED_DONE

        return fill(WAITLISTED_DONE, name=first_name((card.get("person") or {}).get("name") or "") or "them")
    if name == "bookings.decline":
        return fill(TODO_THREAD_COPY["declinedRequest"], name=first_name((card.get("person") or {}).get("name") or "") or "them")
    if name in LESSON_NAMES:
        from app.domains.todo.service.lesson_outcomes import lesson_actor_outcome

        return lesson_actor_outcome(name, card)
    return None


COACH_CONFIRMED = ("bookings.markPaid", "events.markPaid", "orders.markPaid", "money.claimAnswer")


async def _bill_items(t: Db, executed: dict[str, Any]) -> list[str]:
    one = executed.get("bookingId") or executed.get("registrationId")
    if isinstance(executed.get("checkId"), str):
        one = next((c["bookingId"] or c["registrationId"] for c in await t.query(repo.CHECK_BY_ID, [executed["checkId"]])), None)
    if isinstance(one, str):
        return [r["id"] for r in await t.query(repo.BILL_OF, [one])]
    if isinstance(executed.get("orderId"), str):
        members = await t.query(sent_repo.ORDER_MEMBERS, [executed["orderId"]])
        members += await t.query(events_checkout_repo.ORDER_REGS_LOCKED, [executed["orderId"]])
        return [m["id"] for m in members]
    return []


async def refresh_reported_outcome(t: Db, name: str, executed: dict[str, Any]) -> None:
    if name not in COACH_CONFIRMED or (name == "money.claimAnswer" and executed.get("got") is not True):
        return
    items = await _bill_items(t, executed)
    [paid] = await t.query(repo.LAST_PAYMENT, [items])
    if not paid["cents"] or paid["waiting"]:
        return
    outcome = f"Paid {first_name(paid['coach']) or 'your coach'} {format_money(paid['cents'])}"
    await t.query(repo.UPDATE_REPORTED_OUTCOME, [paid["payerId"], [f"pay:{item}" for item in paid["items"]], outcome])


async def item_times(db: Db, cards: Sequence[TodoCardX]) -> dict[str, datetime]:
    out: dict[str, datetime] = {}

    def by(kind: str) -> list[str]:
        return [c["id"] for c in cards if c["kind"] == kind]

    def after(cid: str) -> str:
        i = cid.find(":")
        return cid[i + 1 :] if i >= 0 else cid

    def put(rows: list[TimedRow], key: Callable[[str], str]) -> None:
        for r in rows:
            if r["at"]:
                out[key(r["id"])] = r["at"]

    invites = [after(cid) for cid in by("invite")]
    if invites:
        put(await db.query(thread_repo.INVITES, [invites]), lambda cid: f"invite:{cid}")
    invite_ids = [after(cid) for cid in by("invite_series")]
    for pair in [invite_id.split(":") for invite_id in invite_ids]:
        timed = await db.query(thread_repo.INVITE_SERIES, [pair[0], pair[1]])
        row = timed[0] if timed else None
        if row and row["at"]:
            out[f"invite_series:{pair[0]}:{pair[1]}"] = row["at"]
    offers = [after(cid) for cid in by("offer")]
    if offers:
        put(await db.query(thread_repo.OFFERS_BOOKING, [offers]), lambda cid: f"offer:{cid}")
        put(await db.query(thread_repo.OFFERS_REGISTRATION, [offers]), lambda cid: f"offer:{cid}")
    moves = [after(cid) for cid in by("move_ok")]
    if moves:
        put(await db.query(thread_repo.MOVES, [moves]), lambda cid: f"move:{cid}")
    pays = [after(cid) for cid in by("pay")]
    if pays:
        put(await db.query(thread_repo.INVITES, [pays]), lambda cid: f"pay:{cid}")
        put(await db.query(thread_repo.OFFERS_REGISTRATION, [pays]), lambda cid: f"pay:{cid}")
    checks = [after(cid) for cid in by("claim_check")]
    if checks:
        put(await db.query(thread_repo.CHECKS, [checks]), lambda cid: f"check:{cid}")
    claims = [after(cid) for cid in by("claim")]
    if claims:
        put(await db.query(thread_repo.CLAIMS_BOOKING, [claims]), lambda cid: f"claim:{cid}")
        put(await db.query(thread_repo.CLAIMS_REGISTRATION, [claims]), lambda cid: f"claim:{cid}")
    requests = [after(cid) for cid in by("join_request")]
    if requests:
        put(await db.query(thread_repo.REQUESTS, [requests]), lambda cid: f"request:{cid}")
    waiting = [after(cid) for cid in by("waiting")]
    if waiting:
        put(await db.query(thread_repo.WAITING, [waiting]), lambda cid: f"waiting:{cid}")
    attendance = [after(cid) for cid in by("attendance")]
    if attendance:
        put(await db.query(thread_repo.ATTENDANCE, [attendance]), lambda cid: f"attendance:{cid}")
    changes = [after(cid) for cid in by("move_request")]
    if changes:
        put(await db.query(thread_repo.CHANGE_ANSWER_BY, [changes]), lambda cid: f"move_request:{cid}")
    return out


PENDING_DRAIN_LIMIT = 20


async def enqueue_pending(user_id: str, name: str, data: dict[str, Any], cards: list[TodoCardX] | None) -> None:
    try:
        async with tx() as t:
            await t.query(repo.PENDING_INSERT, [new_id("tdp"), user_id, name, codec.text(data), codec.text(cards)])
    except Exception as error:
        logger.warn("todo.pending_enqueue_failed", {"name": name, "error": error})


def _with_dates(stored: Any) -> Any:
    if isinstance(stored, dict):
        return {key: _with_dates(value) for key, value in stored.items()}
    if isinstance(stored, list):
        return [_with_dates(value) for value in stored]
    return parse(stored) if isinstance(stored, str) and STORED_INSTANT.fullmatch(stored) else stored


def _payload_row(card: TodoCardX, outcome: str, at: datetime | None) -> dict[str, Any]:
    return {
        "item_id": card["id"],
        "kind": card["kind"],
        "title": card["r6"]["title"],
        "context": card["r6"]["context"],
        "detail": " · ".join(p for p in [card["text"], card.get("detail")] if p),
        "path": card["path"],
        "at": clock.iso(at or clock.now()),
        "outcome": outcome,
    }


async def drain_pending_completions(db: Db, actor: Actor) -> None:
    claimed = await db.query(repo.PENDING_CLAIM, [actor["userId"], PENDING_DRAIN_LIMIT])
    if not claimed:
        return
    from app.domains.todo.service.todo_list import todo_cards

    now_ids = {c["id"] for c in await todo_cards(db, actor)}
    async with tx() as t:
        for pending in claimed:
            try:
                name = pending["name"]
                data = _with_dates(pending["data"]) if isinstance(pending["data"], dict) else {}
                cards = _with_dates(pending["cards"]) if isinstance(pending["cards"], list) else await pending_synth.synth_cards(t, actor, name, data)
                rows: list[tuple[TodoCardX, str]] = []
                payload: list[dict[str, Any]] = []
                marked_sid: str | None = None
                if name in ("attendance.everyoneCame", "attendance.marked"):
                    marked_sid = await marked_session_id(t, data)
                if marked_sid is not None:
                    from app.domains.todo.service.coach_cards import attendance_done_rows

                    rows.extend(await attendance_done_rows(t, actor, marked_sid, cards))
                for card in cards:
                    if marked_sid is not None and card["kind"] == "attendance" and card["id"] == f"attendance:{marked_sid}":
                        continue
                    if card["id"] in now_ids:
                        continue
                    if name == "moves.answer" and card["kind"] == "move_request":
                        payload.extend(await move_done_payloads(t, actor, card, data))
                        continue
                    if name == "moves.coachAnswer" and card["kind"] == "move_ask":
                        payload.extend(await move_ask_done_payloads(t, actor, card, data))
                        continue
                    outcome = outcome_for(name, data, card)
                    if outcome:
                        rows.append((card, outcome))
                times = await item_times(t, [card for card, _ in rows])
                payload.extend([_payload_row(card, outcome, times.get(card["id"])) for card, outcome in rows])
                await refresh_reported_outcome(t, name, data)
                if payload:
                    await settle_lesson_done(t, name, payload, data)
                    await t.query(repo.RECORD_COMPLETION, [actor["userId"], codec.text(payload), name])
            except Exception as error:
                logger.warn("todo.pending_drain_failed", {"name": pending["name"], "error": error})
