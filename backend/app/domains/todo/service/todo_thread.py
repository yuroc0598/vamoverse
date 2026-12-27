import asyncio
from collections.abc import Sequence
from datetime import datetime
from typing import Any, Literal

from app.core import clock
from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.types import Actor
from app.domains.bookings.service.attendance_preview import session_attendance_many
from app.domains.calendar.types import Action, TodoCardX, TodoItem, TodoPinned, TodoThread
from app.domains.chat.service.message_details import unread_count
from app.domains.todo.repo import todo_thread as repo
from app.domains.todo.service.card_parts import T, is_overdue, run
from app.domains.todo.service.coach_cards import attendance_shape
from app.domains.todo.service.move_outcomes import move_rows_now
from app.domains.todo.service.pending_cards import drain_pending_completions, item_times
from app.domains.todo.service.todo_list import todo_cards
from app.domains.todo.types import ChatBadge
from app.shared.wording import TODO_THREAD_COPY

DONE_HISTORY_DAYS = 30
DONE_HISTORY_LIMIT = 50
DUE_SOON_MS = 24 * 3_600_000

GROUP_BY_KIND = {
    "invite": "reply",
    "invite_series": "reply",
    "event_invite": "reply",
    "offer": "reply",
    "move_ok": "reply",
    "move_request": "reply",
    "move_ask": "reply",
    "join_request": "reply",
    "join_review": "reply",
    "lesson_request": "reply",
    "waiting": "reply",
    "pay": "pay",
    "claim": "confirm",
    "claim_check": "confirm",
    "attendance": "tasks",
}

GROUP_ORDER = {"reply": 0, "pay": 1, "confirm": 2, "tasks": 3, "done": 4}


def secondary(actions: Sequence[Action]) -> list[Action]:
    primary = next((a for a in actions if a["style"] == "primary"), actions[0] if actions else None)
    if not primary:
        return []
    return [primary, *[a for a in actions if a is not primary and a["key"] != "message"]]


def due_soon(due: datetime | None, now: datetime) -> bool:
    if not due:
        return False
    left = clock.ms(due) - clock.ms(now)
    return 0 < left <= DUE_SOON_MS


def iso_deep(value):
    if isinstance(value, datetime):
        return clock.iso(value)
    if isinstance(value, dict):
        return {k: iso_deep(v) for k, v in value.items()}
    if isinstance(value, list):
        return [iso_deep(v) for v in value]
    return value


def open_item(card: TodoCardX, at: datetime, now: datetime) -> TodoItem:
    r6 = card["r6"]
    due = r6.get("dueAt")
    actions = secondary(card["actions"])
    group: Any = r6.get("group") or GROUP_BY_KIND.get(card["kind"])
    detail = " · ".join(p for p in [card["text"], card.get("detail")] if p)
    if r6.get("more"):
        detail = f"{detail.removesuffix('.')}. {r6['more']}"
    item = TodoItem(
        id=card["id"],
        kind=card["kind"],
        title=r6["title"],
        context=r6.get("context") or "",
        detail=detail,
        at=clock.iso(at),
        state="open",
        outcome=None,
        completedAt=None,
        pending=r6.get("pending"),
        manual=False,
        path=card["path"],
        actions=actions,
        group=group,
        dueAt=clock.iso(due) if due else None,
        dueSoon=due_soon(due, now),
        timeZone=r6.get("timeZone"),
        allowed=[a["key"] for a in actions],
    )
    due_kind: Literal["answer", "pay", "spot_held", "held"] | None = None
    if due:
        if card["kind"] in ("invite", "invite_series", "event_invite", "move_request", "move_ask"):
            due_kind = "answer"
        elif card["kind"] == "offer":
            due_kind = "held"
        elif card["kind"] == "pay":
            due_kind = "spot_held" if r6.get("held") else "pay"
    if due_kind:
        item["dueKind"] = due_kind
    if card["kind"] == "pay":
        item["held"] = bool(r6.get("held"))
    if r6.get("days"):
        item["days"] = r6["days"]
    else:
        item["days"] = []
    if r6.get("sessionKind"):
        item["sessionKind"] = r6["sessionKind"]
    if r6.get("people"):
        item["people"] = r6["people"]
    else:
        item["people"] = []
    if r6.get("payee"):
        item["payee"] = r6["payee"]
    if r6.get("amount"):
        item["amount"] = r6["amount"]
    if r6.get("reason"):
        item["reason"] = r6["reason"]
    if r6.get("note"):
        item["note"] = r6["note"]
    if r6.get("rule"):
        item["rule"] = r6["rule"]
    if r6.get("change"):
        item["change"] = iso_deep(r6["change"])
    if r6.get("invite"):
        item["invite"] = iso_deep(r6["invite"])
    if r6.get("join"):
        item["join"] = iso_deep(r6["join"])
        item["level"] = (r6["join"].get("player") or {}).get("level")
        item["levelNeeds"] = r6["join"].get("levelNeeds")
        item["spotsLeft"] = (r6["join"].get("klass") or {}).get("spotsLeft")
        item["waitingCount"] = r6["join"].get("waitingCount")
    if r6.get("titleMain"):
        item["titleMain"] = r6["titleMain"]
    if r6.get("titleFor"):
        item["titleFor"] = r6["titleFor"]
    if r6.get("lessonRequest"):
        item["lessonRequest"] = iso_deep(r6["lessonRequest"])
    if r6.get("attendance"):
        item["attendance"] = r6["attendance"]
    return item


OVERDUE_OUTCOME = {"offer": "This offer expired", "invite": "This invite expired", "event_invite": "This invite expired"}


def synth_done_item(card: TodoCardX) -> TodoItem | None:
    outcome = OVERDUE_OUTCOME.get(card["kind"])
    if not outcome:
        return None
    r6 = card["r6"]
    due = r6.get("dueAt")
    moment = clock.iso(due) if due else clock.iso(clock.now())
    return TodoItem(
        id=card["id"],
        kind=card["kind"],
        title=r6["title"],
        context=r6.get("context") or "",
        detail="" if card["kind"] == "offer" else " · ".join(p for p in [card["text"], card.get("detail")] if p),
        at=moment,
        state="done",
        outcome=outcome,
        completedAt=moment,
        pending=None,
        manual=False,
        path=card["path"],
        actions=[],
        group="done",
        dueAt=None,
        dueSoon=False,
        allowed=[],
    )


async def open_items(db: Db, actor: Actor, cards: Sequence[TodoCardX] | None = None, at: datetime | None = None) -> list[TodoItem]:
    all_cards = [c for c in (cards if cards is not None else await todo_cards(db, actor, at)) if not is_overdue(c)]
    times = await item_times(db, all_cards)
    now = clock.now()
    items = [open_item(card, times.get(card["id"]) or now, now) for card in all_cards]
    items.sort(key=lambda i: (not i["dueSoon"], GROUP_ORDER.get(i["group"] or "", 9), i["at"], i["id"]))
    return items


async def done_items(db: Db, actor: Actor, open_ids: set[str], synth_cards: Sequence[TodoCardX] = ()) -> list[TodoItem]:
    await drain_pending_completions(db, actor)
    rows = await move_rows_now(db, actor, await db.query(repo.DONE_ITEMS, [actor["userId"], DONE_HISTORY_DAYS, DONE_HISTORY_LIMIT + len(open_ids)]))
    kept = [r for r in rows if r["id"] not in open_ids or r["kind"] == "attendance"][:DONE_HISTORY_LIMIT]
    seen = {r["id"] for r in kept}
    synth = [s for card in synth_cards if card["id"] not in seen for s in [synth_done_item(card)] if s is not None]
    attend: dict[str, Any] = {}
    if actor["providerId"]:
        sids = [r["id"].split("attendance:", 1)[1] for r in kept if r["kind"] == "attendance" and r["id"].startswith("attendance:")]
        if sids:
            facts = await session_attendance_many(db, actor["providerId"], sids)
            attend = {sid: attendance_shape(f) for sid, f in facts.items()}
    out = []
    for r in kept:
        item = TodoItem(
            id=r["id"],
            kind=r["kind"],
            title=r["title"],
            context=r["context"],
            detail=r["detail"],
            at=clock.iso(r["at"]),
            state="done",
            outcome=r["outcome"],
            completedAt=clock.iso(r["completedAt"]),
            pending=None,
            manual=False,
            path=r["path"],
            actions=[],
            group="done",
            dueAt=None,
            dueSoon=False,
            allowed=[],
        )
        if r["kind"] == "attendance":
            sid = r["id"].split("attendance:", 1)[1] if r["id"].startswith("attendance:") else ""
            found = attend.get(sid)
            if found is not None:
                item["attendance"] = found
                if found["players"]:
                    save = run("save", T["saveAttendance"], "attendance.everyoneCame", {"sessionId": sid, "version": found["version"]})
                    item["actions"] = [save]
                    item["allowed"] = ["save"]
        out.append(item)
    out.extend(synth)
    return out


def pinned_of(open_items: Sequence[TodoItem], done: Sequence[TodoItem]) -> TodoPinned:
    def moment(i: TodoItem) -> str:
        return i["at"] if i["state"] == "open" else i["completedAt"] or ""

    pool = open_items or done
    newest = None
    for item in pool:
        if newest is None or moment(item) >= moment(newest):
            newest = item
    if newest is None:
        return {"title": "To do", "count": len(open_items), "preview": TODO_THREAD_COPY["empty"], "at": None}
    if newest["state"] == "done":
        return {"title": "To do", "count": len(open_items), "preview": f"{TODO_THREAD_COPY['donePrefix']} · {newest['outcome']}", "at": newest["completedAt"]}
    return {"title": "To do", "count": len(open_items), "preview": newest["title"], "at": newest["at"]}


async def todo_thread(db: Db, actor: Actor, at: datetime | None = None, include_done: bool = True) -> TodoThread:
    all_cards = await todo_cards(db, actor, at)
    over = [c for c in all_cards if is_overdue(c)]
    open_list = await open_items(db, actor, [c for c in all_cards if not is_overdue(c)], at)
    done = await done_items(db, actor, {i["id"] for i in open_list}, over) if include_done else []
    return {
        "count": len(open_list),
        "pinned": pinned_of(open_list, done),
        "open": open_list,
        "done": done,
        "history": {"days": DONE_HISTORY_DAYS, "limit": DONE_HISTORY_LIMIT},
    }


async def todo_item(db: Db, actor: Actor, item_id: str, at: datetime | None = None, include_done: bool = True) -> TodoItem:
    all_cards = await todo_cards(db, actor, at)
    over = [c for c in all_cards if is_overdue(c)]
    open_list = await open_items(db, actor, [c for c in all_cards if not is_overdue(c)], at)
    found = next((i for i in open_list if i["id"] == item_id), None)
    if found:
        return found
    if not include_done:
        raise fail.not_found("Item")
    done = await done_items(db, actor, set(), over)
    found = next((i for i in done if i["id"] == item_id), None)
    if not found:
        raise fail.not_found("Item")
    return found


async def open_todo_count(db: Db, actor: Actor, at: datetime | None = None) -> int:
    return len([c for c in await todo_cards(db, actor, at) if not is_overdue(c)])


async def chat_badge_of(db: Db, actor: Actor, at: datetime | None = None) -> ChatBadge:
    unread, todo = await asyncio.gather(unread_count(db, actor["userId"]), open_todo_count(db, actor, at))
    return {"unread": unread, "todo": todo, "total": unread + todo}
