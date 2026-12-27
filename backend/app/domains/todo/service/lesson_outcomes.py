from __future__ import annotations

from typing import Any, Literal

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.domains.bookings.types import LessonCard
from app.domains.calendar.types import TodoCardX
from app.domains.todo.repo import todo_completion as completion_repo
from app.domains.todo.repo import todo_list as repo
from app.shared.names import first_name

Viewer = Literal["coach", "family"]

LESSON_NAMES = frozenset({"lesson.waitlisted", "lesson.declined", "lesson.removed", "lesson.taken_back"})

COACH_PATH = "/students"
FAMILY_PATH = "/lessons"


def lesson_title(side: Viewer, asker: str, kind: str, kid: str | None, coach: str = "") -> str:
    if side == "family":
        if kind == "hitting":
            base = f"You asked to hit with {coach}" if coach else "You asked to hit"
        else:
            base = "You asked for a private lesson"
            if coach:
                base += f" with {coach}"
        if kid:
            base += f" for {kid}"
        return base
    return f"{asker} wants a hitting session" if kind == "hitting" else f"{asker} wants a private lesson"


def lesson_done_title(side: Viewer, asker: str, kind: str, kid: str | None) -> str:
    if side == "family":
        base = "You asked to hit" if kind == "hitting" else "You asked for a private lesson"
        if kid:
            base += f" for {kid}"
        return base
    if kind == "hitting":
        return f"{asker} asked to hit"
    base = f"{asker} asked for a private lesson"
    if kid:
        base += f" for {kid}"
    return base


def lesson_facts_of(card: LessonCard) -> dict[str, Any]:
    player = card["player"] if isinstance(card.get("player"), dict) else {}
    asked = card["askedBy"] if isinstance(card.get("askedBy"), dict) else {}
    coach = card["coach"] if isinstance(card.get("coach"), dict) else {}
    return {
        "requestId": card["requestId"],
        "kind": card["kind"],
        "asker": str(asked.get("name") or ""),
        "coach": str(coach.get("name") or ""),
        "kid": str(player.get("forChild") or "") or None,
        "playerId": player.get("playerId"),
    }


def lesson_outcome(name: str, facts: dict[str, Any], side: Viewer) -> str | None:
    asker = first_name(str(facts.get("asker") or ""))
    coach = first_name(str(facts.get("coach") or ""))
    kid = first_name(str(facts.get("kid") or "")) or None
    who = kid or asker
    you = kid or "you"
    if name == "lesson.waitlisted":
        return f"You put {who} on the waitlist" if side == "coach" else f"{coach} put {you} on the waitlist"
    if name == "lesson.declined":
        return f"Declined {asker}\u2019s request" if side == "coach" else f"{coach} declined your request"
    if name == "lesson.removed":
        return f"Took {who} off the waitlist" if side == "coach" else f"{coach} took {you} off the waitlist"
    if name == "lesson.taken_back":
        return f"{asker} took the request back" if side == "coach" else "You took the request back"
    return None


async def lesson_counterpart(t: Db, name: str, data: dict[str, Any]) -> tuple[str, dict[str, Any]] | None:
    rid = data.get("requestId")
    if not isinstance(rid, str) or name not in LESSON_NAMES:
        return None
    facts = await maybe_one(t, repo.LESSON_REQUEST_FACTS, [rid])
    if facts is None:
        return None
    asker = facts["asker"] or ""
    coach = facts["coach"] or ""
    kid = facts["player"] if facts["guardianUserId"] else None
    made = {"kind": facts["kind"], "asker": asker, "coach": coach, "kid": kid}
    if name == "lesson.taken_back":
        outcome = lesson_outcome(name, made, "coach")
        title = lesson_done_title("coach", first_name(asker), facts["kind"], first_name(kid or "") or None)
        return facts["coachUserId"], {
            "item_id": f"lesson:{rid}",
            "kind": "lesson_request",
            "title": title,
            "context": "",
            "detail": title,
            "path": COACH_PATH,
            "at": clock.iso(clock.now()),
            "outcome": outcome,
        }
    outcome = lesson_outcome(name, made, "family")
    title = lesson_done_title("family", first_name(asker), facts["kind"], first_name(kid or "") or None)
    return facts["bookedByUserId"], {
        "item_id": f"lesson:{rid}",
        "kind": "lesson_request",
        "title": title,
        "context": "",
        "detail": title,
        "path": FAMILY_PATH,
        "at": clock.iso(clock.now()),
        "outcome": outcome,
    }


def lesson_actor_outcome(name: str, card: TodoCardX) -> str | None:
    facts = (card.get("r6") or {}).get("lessonFacts") or {}
    return lesson_outcome(name, facts, "family" if name == "lesson.taken_back" else "coach")


async def retitle_lesson_done(t: Db, name: str, payload: list[dict[str, Any]]) -> None:
    if name not in LESSON_NAMES:
        return
    side = "family" if name == "lesson.taken_back" else "coach"
    for item in payload:
        if item.get("kind") != "lesson_request" or not str(item.get("item_id") or "").startswith("lesson:"):
            continue
        facts = await maybe_one(t, repo.LESSON_REQUEST_FACTS, [str(item["item_id"])[7:]])
        if facts is None:
            continue
        title = lesson_done_title(side, first_name(facts["asker"] or ""), facts["kind"], first_name(facts["player"] or "") if facts["guardianUserId"] else None)
        item["title"] = title
        item["detail"] = title


async def settle_lesson_done(t: Db, name: str, payload: list[dict[str, Any]], data: dict[str, Any]) -> None:
    await retitle_lesson_done(t, name, payload)
    await record_lesson_counterpart(t, name, data)


async def record_lesson_counterpart(t: Db, name: str, data: dict[str, Any]) -> None:
    if name not in LESSON_NAMES:
        return
    other = await lesson_counterpart(t, name, data)
    if other is not None:
        await t.query(completion_repo.RECORD_COMPLETION, [other[0], codec.text([other[1]]), name])
