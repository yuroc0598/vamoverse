import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one, tx
from app.core.log import logger
from app.domains.accounts.types import Actor
from app.domains.calendar.types import TodoCardX, Watch
from app.domains.todo.repo import todo_completion as repo
from app.domains.todo.service.coach_cards import attendance_done_rows
from app.domains.todo.service.lesson_outcomes import LESSON_NAMES, settle_lesson_done
from app.domains.todo.service.move_done import move_ask_done_payloads, move_done_payloads
from app.domains.todo.service.pending_cards import (
    enqueue_pending,
    item_times,
    outcome_for,
    refresh_reported_outcome,
)
from app.domains.todo.service.pending_synth import capture_prestate
from app.domains.todo.service.pending_targets import lesson_card as lesson_synth_card
from app.domains.todo.service.pending_targets import marked_session_id
from app.domains.todo.service.todo_list import todo_cards
from app.shared.wording import ATTENDANCE_COPY, CLAIMS_COPY

WATCHED = frozenset(
    {
        "bookings.declineInvite",
        "bookings.acceptInvite",
        "bookings.moveAnswer",
        "moves.cantMakeIt",
        "money.claimAnswer",
        "bookings.markPaid",
        "events.markPaid",
        "orders.markPaid",
        "bookings.approve",
        "bookings.decline",
        "bookings.admit",
        "events.admit",
        "attendance.everyoneCame",
        "attendance.marked",
        "moves.answer",
        "moves.okPlayers",
        "money.cardPaid",
        "bookings.markSent",
        "events.markSent",
        "orders.markSent",
        "events.declineInvite",
        "events.register",
        "join.waitlisted",
        "moves.coachAnswer",
        "lesson.waitlisted",
        "lesson.declined",
        "lesson.removed",
        "lesson.taken_back",
    }
)

WATCH_BUDGET_MS = 1500
RECORD_BUDGET_MS = 2500
STATEMENT_TIMEOUT_MS = 750
LOCK_TIMEOUT_MS = 250


def changed_by_this_run(name: str, result: Any) -> bool:
    out = result if isinstance(result, dict) else {}
    if name == "money.claimAnswer":
        return out.get("message") != CLAIMS_COPY["alreadyAnswered"]
    if name == "attendance.everyoneCame":
        return out.get("message") not in (ATTENDANCE_COPY["already"], ATTENDANCE_COPY["nobody"])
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


async def settle_watch(db: Db, payment_id: str) -> tuple[Watch | None, dict[str, Any]]:
    from app.domains.accounts.service.accounts import load_actor

    rows = await db.query(repo.SETTLE_PAYMENTS, [payment_id])
    payers = {r["payerUserId"] for r in rows}
    if len(payers) != 1:
        return None, {}
    [payer] = payers
    actor = await load_actor(db, payer)
    if actor is None:
        return None, {}
    data: dict[str, Any] = {
        "payerUserId": payer,
        "bookingIds": [r["bookingId"] for r in rows if r["bookingId"]],
        "registrationIds": [r["registrationId"] for r in rows if r["registrationId"]],
        "chargedCents": {},
        "invitedBids": [],
        "offeredBids": [],
        "invitedRids": [],
        "offeredRids": [],
        "seriesOf": {},
    }
    for r in rows:
        for key in ("bookingId", "registrationId"):
            if r[key]:
                data["chargedCents"][r[key]] = data["chargedCents"].get(r[key], 0) + (r["amountCents"] or 0)
    if data["bookingIds"]:
        data["invitedBids"] = [r["id"] for r in await db.query(repo.SETTLE_PRE_STATUS, [data["bookingIds"]])]
        data["offeredBids"] = [r["id"] for r in await db.query(repo.SETTLE_PRE_OFFERED, [data["bookingIds"]])]
        for bid in data["invitedBids"]:
            group = await _series_group(db, bid)
            if group:
                data["seriesOf"][bid] = group
    if data["registrationIds"]:
        for r in await db.query(repo.SETTLE_REG_STATUS, [data["registrationIds"]]):
            if r["status"] == "invited":
                data["invitedRids"].append(r["id"])
            elif r["status"] == "offered":
                data["offeredRids"].append(r["id"])
    return await watch_completion("money.cardPaid", actor), data


async def _series_group(db: Db, booking_id: str) -> list[str] | None:
    from app.domains.bookings.repo import invites as invites_repo

    [player] = await db.query(repo.BOOKING_PLAYER, [booking_id])
    offering = await maybe_one(db, repo.BOOKING_OFFERING, [booking_id])
    if offering is None or not player["playerId"]:
        return None
    rows = await db.query(invites_repo.SERIES_IDS, [offering["offeringId"], player["playerId"], clock.business_now()])
    ids = [r["id"] for r in rows]
    return ids if len(ids) > 1 else None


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


async def _prestate(name: str, given: dict[str, Any]) -> dict[str, Any]:
    try:
        async with tx() as t:
            return await capture_prestate(t, name, given)
    except Exception as error:
        logger.warn("todo.prestate_failed", {"name": name, "error": error})
        return {}


async def finishing_todo[T](name: str, actor: Actor, given: dict[str, Any], work: Callable[[], Awaitable[T]]) -> T:
    prestate = await _prestate(name, given) if name in WATCHED else {}
    watch = await watch_completion(name, actor)
    result = await work()
    if name not in WATCHED or not changed_by_this_run(name, result):
        return result
    executed = {**given, **prestate}
    if watch:
        await record_completion(watch, executed, result)
    else:
        await enqueue_pending(actor["userId"], name, executed, None)
    return result


async def record_completion(watch: Watch, data: dict[str, Any], result: Any = None) -> None:
    try:
        executed = data
        if not changed_by_this_run(watch["name"], result):
            return

        async def run(t: Db, live: Callable[[], bool]) -> bool:
            now_ids = {c["id"] for c in await todo_cards(t, watch["actor"])}
            rows: list[tuple[TodoCardX, str]] = []
            payload: list[dict[str, Any]] = []
            marked_sid: str | None = None
            if watch["name"] in ("attendance.everyoneCame", "attendance.marked"):
                marked_sid = await marked_session_id(t, executed)
            if marked_sid is not None:
                rows.extend(await attendance_done_rows(t, watch["actor"], marked_sid, watch["cards"]))
            for card in watch["cards"]:
                if marked_sid is not None and card["kind"] == "attendance" and card["id"] == f"attendance:{marked_sid}":
                    continue
                if card["id"] in now_ids:
                    continue
                if watch["name"] == "moves.answer" and card["kind"] == "move_request":
                    payload.extend(await move_done_payloads(t, watch["actor"], card, executed))
                    continue
                if watch["name"] == "moves.coachAnswer" and card["kind"] == "move_ask":
                    payload.extend(await move_ask_done_payloads(t, watch["actor"], card, executed))
                    continue
                outcome = outcome_for(watch["name"], executed, card)
                if outcome:
                    rows.append((card, outcome))
            if not live():
                return False
            if watch["name"] in LESSON_NAMES and not rows and isinstance(executed.get("requestId"), str):
                synth = await lesson_synth_card(t, executed["requestId"], watch["name"])
                if synth is not None:
                    outcome = outcome_for(watch["name"], executed, synth)
                    if outcome:
                        rows.append((synth, outcome))
            times = await item_times(t, [card for card, _ in rows])
            if not live():
                return False
            payload.extend(
                [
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
            )
            await refresh_reported_outcome(t, watch["name"], executed)
            if not payload:
                return False
            await settle_lesson_done(t, watch["name"], payload, executed)
            await t.query(repo.RECORD_COMPLETION, [watch["actor"]["userId"], codec.text(payload), watch["name"]])
            return True

        done = await bounded_tx(RECORD_BUDGET_MS, run)
        if done is None:
            await enqueue_pending(watch["actor"]["userId"], watch["name"], executed, watch["cards"])
    except Exception as error:
        logger.warn("todo.record_failed", {"name": watch["name"], "error": error})
        try:
            await enqueue_pending(watch["actor"]["userId"], watch["name"], executed, watch["cards"])
        except Exception as retry_error:
            logger.warn("todo.pending_enqueue_failed", {"name": watch["name"], "error": retry_error})
