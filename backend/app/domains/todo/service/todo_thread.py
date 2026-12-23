import asyncio
from collections.abc import Callable, Sequence
from datetime import datetime

from app.core import clock
from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.types import Actor
from app.domains.calendar.types import Action, TodoCardX, TodoItem, TodoPinned, TodoThread
from app.domains.chat.service.message_details import unread_count
from app.domains.todo.repo import todo_thread as repo
from app.domains.todo.service.todo_list import todo_cards
from app.domains.todo.types import ChatBadge, TimedRow
from app.shared.wording import TODO_THREAD_COPY

DONE_HISTORY_DAYS = 30
DONE_HISTORY_LIMIT = 50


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
        put(await db.query(repo.INVITES, [invites]), lambda cid: f"invite:{cid}")
    invite_ids = [after(cid) for cid in by("invite_series")]
    for pair in [invite_id.split(":") for invite_id in invite_ids]:
        timed = await db.query(repo.INVITE_SERIES, [pair[0], pair[1]])
        row = timed[0] if timed else None
        if row and row["at"]:
            out[f"invite_series:{pair[0]}:{pair[1]}"] = row["at"]
    offers = [after(cid) for cid in by("offer")]
    if offers:
        put(await db.query(repo.OFFERS_BOOKING, [offers]), lambda cid: f"offer:{cid}")
        put(await db.query(repo.OFFERS_REGISTRATION, [offers]), lambda cid: f"offer:{cid}")
    moves = [after(cid) for cid in by("move_ok")]
    if moves:
        put(await db.query(repo.MOVES, [moves]), lambda cid: f"move:{cid}")
    pays = [after(cid) for cid in by("pay")]
    if pays:
        put(await db.query(repo.INVITES, [pays]), lambda cid: f"pay:{cid}")
        put(await db.query(repo.OFFERS_REGISTRATION, [pays]), lambda cid: f"pay:{cid}")
    checks = [after(cid) for cid in by("claim_check")]
    if checks:
        put(await db.query(repo.CHECKS, [checks]), lambda cid: f"check:{cid}")
    claims = [after(cid) for cid in by("claim")]
    if claims:
        put(await db.query(repo.CLAIMS_BOOKING, [claims]), lambda cid: f"claim:{cid}")
        put(await db.query(repo.CLAIMS_REGISTRATION, [claims]), lambda cid: f"claim:{cid}")
    requests = [after(cid) for cid in by("join_request")]
    if requests:
        put(await db.query(repo.REQUESTS, [requests]), lambda cid: f"request:{cid}")
    waiting = [after(cid) for cid in by("waiting")]
    if waiting:
        put(await db.query(repo.WAITING, [waiting]), lambda cid: f"waiting:{cid}")
    attendance = [after(cid) for cid in by("attendance")]
    if attendance:
        put(await db.query(repo.ATTENDANCE, [attendance]), lambda cid: f"attendance:{cid}")
    return out


def secondary(actions: Sequence[Action]) -> list[Action]:
    primary = next((a for a in actions if a["style"] == "primary"), actions[0] if actions else None)
    if not primary:
        return []
    other = next((a for a in actions if a is not primary and a["key"] != "message"), None)
    return [primary, other] if other else [primary]


async def open_items(db: Db, actor: Actor, cards: Sequence[TodoCardX] | None = None, at: datetime | None = None) -> list[TodoItem]:
    all_cards = cards if cards is not None else await todo_cards(db, actor, at)
    times = await item_times(db, all_cards)
    now = clock.now()
    items = [
        TodoItem(
            id=card["id"],
            kind=card["kind"],
            title=card["r6"]["title"],
            context=card["r6"]["context"],
            detail=" · ".join(p for p in [card["text"], card.get("detail")] if p),
            at=clock.iso(times.get(card["id"]) or now),
            state="open",
            outcome=None,
            completedAt=None,
            pending=card["r6"].get("pending"),
            manual=False,
            path=card["path"],
            actions=secondary(card["actions"]),
        )
        for card in all_cards
    ]
    items.sort(key=lambda i: (i["at"], i["id"]))
    return items


async def done_items(db: Db, actor: Actor, open_ids: set[str]) -> list[TodoItem]:
    rows = await db.query(repo.DONE_ITEMS, [actor["userId"], DONE_HISTORY_DAYS, DONE_HISTORY_LIMIT + len(open_ids)])
    return [
        TodoItem(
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
        )
        for r in rows
        if r["id"] not in open_ids
    ][:DONE_HISTORY_LIMIT]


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


async def todo_thread(db: Db, actor: Actor, at: datetime | None = None) -> TodoThread:
    open_list = await open_items(db, actor, None, at)
    done = await done_items(db, actor, {i["id"] for i in open_list})
    return {
        "count": len(open_list),
        "pinned": pinned_of(open_list, done),
        "open": open_list,
        "done": done,
        "history": {"days": DONE_HISTORY_DAYS, "limit": DONE_HISTORY_LIMIT},
    }


async def todo_item(db: Db, actor: Actor, item_id: str, at: datetime | None = None) -> TodoItem:
    open_list = await open_items(db, actor, None, at)
    found = next((i for i in open_list if i["id"] == item_id), None)
    if found:
        return found
    done = await done_items(db, actor, set())
    found = next((i for i in done if i["id"] == item_id), None)
    if not found:
        raise fail.not_found("Item")
    return found


async def open_todo_count(db: Db, actor: Actor, at: datetime | None = None) -> int:
    return len(await todo_cards(db, actor, at))


async def chat_badge_of(db: Db, actor: Actor, at: datetime | None = None) -> ChatBadge:
    unread, todo = await asyncio.gather(unread_count(db, actor["userId"]), open_todo_count(db, actor, at))
    return {"unread": unread, "todo": todo, "total": unread + todo}
