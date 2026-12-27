from __future__ import annotations

from typing import Any, Literal

from app.core.db import Db
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.bookings.service.requests import read_join_cards
from app.domains.calendar.types import Action, TodoCardX
from app.domains.todo.service.card_parts import T, open_, person, run
from app.domains.todo.service.move_items import day_parts
from app.shared.action_request import ADDRESSES
from app.shared.format import format_money
from app.shared.names import first_name

WAITLIST_LABEL = "Add to waitlist"
WAITLISTED_OUTCOME = "Added {name} to the waitlist."
SESSION_NOUNS = {"private": "lesson", "semi_private": "group", "group": "group", "hitting": "hitting"}


def _versioned_action(key: str, label: str, command: str, request_id: str, version: str, style: Literal["primary", "secondary"], confirm: Any = None) -> Action:
    return {
        "key": key,
        "label": label,
        "style": style,
        "command": command,
        "input": {"bookingId": request_id},
        "request": {
            "method": "POST",
            "path": ADDRESSES[command][1].format_map({"requestId": request_id}),
            "body": {"version": version},
        },
        "path": None,
        "confirm": confirm,
    }


def join_actions(request_id: str, join: dict[str, Any], player_name: str, messageable: bool) -> list[Action]:
    version = join["version"]
    actions: list[Action] = [
        _versioned_action("accept", T["accept"], "join.accept", request_id, version, "primary"),
        _versioned_action("add_to_waitlist", WAITLIST_LABEL, "join.waitlisted", request_id, version, "secondary"),
        _versioned_action(
            "decline",
            T["decline"],
            "join.decline",
            request_id,
            version,
            "secondary",
            {"text": fill(T["declineRequest"], name=first_name(player_name)), "confirmLabel": T["decline"]},
        ),
    ]
    if messageable:
        actions.append(run("message", T["message"], "messages.start", {"bookingId": request_id}, "secondary"))
    return actions


async def read_coach_joins(db: Db, request_ids: list[str]) -> dict[str, Any]:
    if not request_ids:
        return {}
    return dict(await read_join_cards(db, request_ids, "coach"))


async def read_family_joins(db: Db, request_ids: list[str]) -> dict[str, Any]:
    if not request_ids:
        return {}
    return dict(await read_join_cards(db, request_ids, "family"))


def join_review_card(b: dict[str, Any], path: str, join: dict[str, Any]) -> TodoCardX:
    cents = join["klass"]["priceCents"]
    self = bool(b["self"])
    return {
        "id": f"join_review:{b['id']}",
        "kind": "join_review",
        "badge": True,
        "path": path,
        "person": person(b["coach"], b["coachPhoto"]),
        "r6": {
            "title": fill(T["klassChanged"], title=b["title"]),
            "context": join["changedNote"] or T["reviewChanges"],
            "join": join,
            "days": [day_parts(join["klass"]["startsAt"], b["timezone"], False)],
            "sessionKind": SESSION_NOUNS.get(b["kind"], "group"),
            "people": [] if self else [{"playerId": b["playerId"], "name": b["playerName"] or ""}],
            "amount": {"text": format_money(cents), "cents": cents},
        },
        "text": join["changedNote"] or T["reviewChanges"],
        "actions": [open_("review", T["review"], path, "primary")],
    }


async def join_review_cards(db: Db, actor: Actor, rows: list[dict[str, Any]]) -> list[TodoCardX]:
    if not rows:
        return []
    joins = await read_family_joins(db, [b["id"] for b in rows])
    cards = []
    for b in rows:
        join = joins.get(b["id"])
        if join is None or not join["changed"] or join["state"] not in ("open", "waitlisted"):
            continue
        cards.append(join_review_card(b, f"/b/{b['id']}", join))
    return cards


def join_fallback_outcome(name: str, card: TodoCardX) -> str | None:
    from app.shared.wording import TODO_THREAD_COPY

    who = first_name((card.get("person") or {}).get("name") or "") or "them"
    if name in ("bookings.approve", "join.accept"):
        return fill(TODO_THREAD_COPY["letIn"], name=who)
    if name in ("bookings.decline", "join.decline"):
        return fill(TODO_THREAD_COPY["declinedRequest"], name=who)
    if name == "join.waitlisted":
        return fill(WAITLISTED_OUTCOME, name=who)
    return None
