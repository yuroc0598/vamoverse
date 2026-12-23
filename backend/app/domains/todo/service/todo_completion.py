import asyncio
import re
from collections.abc import Awaitable, Callable
from typing import Any

from app.core import clock
from app.core import json as codec
from app.core.db import Db, tx
from app.core.log import logger
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.calendar.types import TodoCardX, Watch
from app.domains.todo.repo import todo_completion as repo
from app.domains.todo.service.todo_list import todo_cards
from app.domains.todo.service.todo_thread import item_times
from app.shared.names import first_name
from app.shared.wording import CLAIMS_COPY, TODO_THREAD_COPY

IGNORED_INPUT_KEYS = frozenset({"method", "ledgerSnapshot", "token", "allInSeries"})


def _strict_equal(left: Any, right: Any) -> bool:
    if isinstance(left, bool) or isinstance(right, bool):
        return left is right
    if isinstance(left, (int, float)) and isinstance(right, (int, float)):
        return left == right
    return type(left) is type(right) and left == right


def same_input(action: dict[str, str | bool | None] | None, executed: dict[str, Any]) -> bool:
    if not action:
        return False
    keys = [k for k in action if k not in IGNORED_INPUT_KEYS]
    return len(keys) > 0 and all(k in executed and _strict_equal(action[k], executed[k]) for k in keys)


WATCHED = frozenset(
    {
        "bookings.declineInvite",
        "bookings.acceptInvite",
        "bookings.moveAnswer",
        "money.claimAnswer",
        "bookings.markPaid",
        "events.markPaid",
        "orders.markPaid",
        "bookings.approve",
        "bookings.decline",
        "bookings.admit",
        "events.admit",
        "attendance.everyoneCame",
    }
)

WATCH_BUDGET_MS = 1500
RECORD_BUDGET_MS = 2500
STATEMENT_TIMEOUT_MS = 750
LOCK_TIMEOUT_MS = 250

_AMOUNT_RE = re.compile(r"\$[\d,]+(?:\.\d{2})?", re.ASCII)


def amount_in(card: TodoCardX) -> str | None:
    m = _AMOUNT_RE.search(f"{card['r6']['title']} {card['text']}")
    return m.group(0) if m else None


def payer_of(card: TodoCardX) -> str:
    person = card.get("person")
    return person["name"] if person and person.get("name") else ""


def outcome_for(name: str, data: dict[str, Any], card: TodoCardX) -> str | None:
    booking_path = f"/b/{data['bookingId']}" if isinstance(data.get("bookingId"), str) else None
    if name == "bookings.acceptInvite":
        if (card["kind"] == "invite" or card["kind"] == "invite_series") and card["path"] == booking_path:
            return fill(TODO_THREAD_COPY["acceptedInvite"], coach=first_name((card.get("person") or {}).get("name") or "") or "your coach")
        return None
    action = next((a for a in card["actions"] if a["command"] == name and same_input(a["input"], data)), None)
    if not action:
        return None
    if name == "bookings.declineInvite":
        return fill(TODO_THREAD_COPY["declinedInvite"], coach=first_name((card.get("person") or {}).get("name") or "") or "your coach")
    if name == "bookings.moveAnswer":
        return TODO_THREAD_COPY["confirmedMove"]
    if name == "money.claimAnswer" or name.endswith(".markPaid"):
        amount = amount_in(card)
        payer = first_name(payer_of(card) or "") or "them"
        if amount:
            return fill(TODO_THREAD_COPY["confirmedPayment"], amount=amount, payer=payer)
        return fill(TODO_THREAD_COPY["confirmedPaymentNoAmount"], payer=payer)
    if name in ("bookings.approve", "bookings.admit", "events.admit"):
        return fill(TODO_THREAD_COPY["letIn"], name=first_name((card.get("person") or {}).get("name") or "") or "them")
    if name == "bookings.decline":
        return fill(TODO_THREAD_COPY["declinedRequest"], name=first_name((card.get("person") or {}).get("name") or "") or "them")
    if name == "attendance.everyoneCame":
        return TODO_THREAD_COPY["attendanceAll"]
    return None


def changed_by_this_run(name: str, result: Any) -> bool:
    out = result if isinstance(result, dict) else {}
    if name == "money.claimAnswer":
        return out.get("message") != CLAIMS_COPY["alreadyAnswered"]
    if name == "attendance.everyoneCame":
        marked: int | float | None = out.get("marked")
        return type(marked) in (int, float) and (marked or 0) > 0
    return True


async def with_deadline[T](job: Awaitable[T], ms: int) -> T | None:
    try:
        return await asyncio.wait_for(asyncio.ensure_future(job), ms / 1000)
    except asyncio.CancelledError:
        raise
    except Exception:
        return None


async def bounded_tx[T](ms: int, fn: Callable[[Db, Callable[[], bool]], Awaitable[T]]) -> T | None:
    live = True

    async def job() -> T:
        async with tx() as t:
            await t.query(f"SET LOCAL statement_timeout = {STATEMENT_TIMEOUT_MS}")
            await t.query(f"SET LOCAL lock_timeout = {LOCK_TIMEOUT_MS}")
            return await fn(t, lambda: live)

    try:
        return await with_deadline(job(), ms)
    finally:
        live = False


async def watch_completion(name: str, actor: Actor | None) -> Watch | None:
    if not actor or name not in WATCHED:
        return None
    try:
        cards = await bounded_tx(WATCH_BUDGET_MS, lambda t, _live: todo_cards(t, actor))
        if cards is None:
            logger.warn("todo.watch_skipped", {"name": name})
            return None
        return {"actor": actor, "name": name, "cards": cards}
    except Exception as error:
        logger.warn("todo.watch_failed", {"name": name, "error": error})
        return None


async def finishing_todo[T](name: str, actor: Actor, given: dict[str, Any], work: Callable[[], Awaitable[T]]) -> T:
    watch = await watch_completion(name, actor)
    result = await work()
    if watch:
        await record_completion(watch, given, result)
    return result


async def record_completion(watch: Watch, data: dict[str, Any], result: Any = None) -> None:
    try:
        executed = data
        if not changed_by_this_run(watch["name"], result):
            return

        async def run(t: Db, live: Callable[[], bool]) -> bool:
            now_ids = {c["id"] for c in await todo_cards(t, watch["actor"])}
            rows: list[tuple[TodoCardX, str]] = []
            for card in watch["cards"]:
                if card["id"] in now_ids:
                    continue
                outcome = outcome_for(watch["name"], executed, card)
                if outcome:
                    rows.append((card, outcome))
            if not rows or not live():
                return False
            times = await item_times(t, [card for card, _ in rows])
            if not live():
                return False
            payload = [
                {
                    "item_id": card["id"],
                    "kind": card["kind"],
                    "title": card["r6"]["title"],
                    "context": card["r6"]["context"],
                    "detail": " · ".join(p for p in [card["text"], card.get("detail")] if p),
                    "path": card["path"],
                    "at": clock.iso(times.get(card["id"]) or clock.now()),
                    "outcome": outcome,
                }
                for card, outcome in rows
            ]
            await t.query(repo.RECORD_COMPLETION, [watch["actor"]["userId"], codec.text(payload), watch["name"]])
            return True

        done = await bounded_tx(RECORD_BUDGET_MS, run)
        if done is None:
            logger.warn("todo.record_skipped", {"name": watch["name"]})
    except Exception as error:
        logger.warn("todo.record_failed", {"name": watch["name"], "error": error})
