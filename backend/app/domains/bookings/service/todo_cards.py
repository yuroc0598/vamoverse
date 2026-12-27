from __future__ import annotations

from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Any, Literal, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.core import clock
from app.domains.bookings.service.owed import due_after_failure
from app.shared.format_money import format_money

if TYPE_CHECKING:
    from app.domains.bookings.types import SessionAttendance, TodoDay, TodoFields, TodoPerson, TodoSessionKind

TodoGroup = Literal["reply", "pay", "confirm", "tasks", "done"]

KIND_OF: dict[str, TodoSessionKind] = {"private": "lesson", "semi_private": "lesson", "group": "group", "hitting": "hitting"}

COACH_JOIN_VERBS = {"accept", "add_to_waitlist", "decline"}

COACH_LESSON_VERBS = {"pick_time", "add_to_waitlist", "decline", "remove"}


def _at(raw: str | datetime | None) -> datetime | None:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=UTC)
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def _iso(at: datetime) -> str:
    return at.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _zone(name: str | None) -> str:
    try:
        ZoneInfo(name or "")
        return name or "UTC"
    except ZoneInfoNotFoundError:
        return "UTC"


def _day_of(at: datetime, zone: str) -> TodoDay:
    local = at.astimezone(ZoneInfo(zone))
    return {"date": local.date().isoformat(), "label": f"{local:%a}, {local:%b} {local.day}", "changed": False}


def _day(raw: str | datetime | None, zone: str) -> TodoDay | None:
    at = _at(raw)
    return _day_of(at, zone) if at else None


def _due_soon(due_at: str | None, now_ms: int) -> bool:
    at = _at(due_at)
    return at is not None and clock.ms(at) <= now_ms + 86_400_000


def _text(raw: Any) -> str | None:
    return raw if isinstance(raw, str) else None


def _session_kind(row: dict[str, Any] | None, fallback: TodoSessionKind | None = None) -> TodoSessionKind | None:
    if row is None:
        return fallback
    found = KIND_OF.get(str(row.get("kind")))
    return found if found is not None else fallback


def _keys(actions: Any) -> list[str]:
    out: list[str] = []
    if isinstance(actions, list):
        for a in actions:
            if isinstance(a, dict):
                key = _text(cast(dict[str, Any], a).get("key"))
                if key:
                    out.append(key)
    return out


def bill_members(card: dict[str, Any]) -> list[tuple[str | None, str, dict[str, Any]]]:
    members = card.get("members")
    out: list[tuple[str | None, str, dict[str, Any]]] = []
    if isinstance(members, list):
        for m in members:
            if not isinstance(m, dict):
                continue
            member = cast(dict[str, Any], m)
            mid = _text(member.get("id"))
            if mid:
                out.append((_text(member.get("kind", member.get("scope", card.get("scope")))), mid, member))
        return out
    member = cast(dict[str, Any], card.get("member") or {})
    mid = _text(member.get("id"))
    if mid:
        out.append((_text(card.get("scope")), mid, member))
    return out


def move_fields(card: dict[str, Any], mine: set[str], now_ms: int) -> TodoFields:
    open_ = card.get("state") == "open"
    due = card.get("answerBy") if open_ else None
    dates = card.get("dates") or []
    days: list[TodoDay] = []
    for d in dates:
        zone = _zone(d.get("timezone"))
        new = _day((d.get("new") or {}).get("startsAt"), zone)
        if new is None:
            continue
        old = _day((d.get("old") or {}).get("startsAt"), zone)
        new["changed"] = old is not None and old["date"] != new["date"]
        days.append(new)
    cents = 0
    matched = False
    for d in dates:
        for b in d.get("bookings") or []:
            if b.get("playerId") in mine:
                matched = True
                cents += (b.get("back") or {}).get("totalCents") or 0
    reason = card.get("reason") or {}
    return {
        "group": "reply" if open_ else "done",
        "dueAt": due,
        "dueSoon": _due_soon(due, now_ms),
        "timeZone": (dates[0] or {}).get("timezone") if dates else None,
        "days": days,
        "sessionKind": dates[0].get("kind") if dates else None,
        "people": [{"playerId": _text(p.get("playerId")), "name": _text(p.get("name")) or ""} for p in cast(list[Any], card.get("players") or [])],
        "amount": {"text": format_money(cents), "cents": cents} if matched else None,
        "reason": {"key": reason["key"], "label": reason["label"]} if reason.get("key") else None,
        "note": card.get("note"),
        "allowed": list(card.get("allowed") or []),
        "change": card,
        "level": None,
        "levelNeeds": None,
        "spotsLeft": None,
        "sentAt": None,
        "payee": None,
    }


def join_fields(card: dict[str, Any], sessions: dict[str, dict[str, Any]], now_ms: int) -> TodoFields:
    allowed = list(card.get("allowed") or [])
    coach = bool(set(allowed) & COACH_JOIN_VERBS)
    state = card.get("state")
    if state == "open" and (coach or card.get("changed")):
        group: TodoGroup = "reply"
    elif state in ("open", "waitlisted"):
        group = "tasks"
    else:
        group = "done"
    klass = card.get("klass") or {}
    seen = card.get("seen") or {}
    row = sessions.get(_text(klass.get("sessionId")) or "")
    zone = _zone(row["timezone"] if row else None)
    day = _day(klass.get("startsAt"), zone)
    seen_day = _day(seen.get("startsAt"), zone)
    if day is not None:
        day["changed"] = seen_day is not None and seen_day["date"] != day["date"]
    player = card.get("player") or {}
    price = klass.get("priceCents") or 0
    due = klass.get("startsAt") if group != "done" else None
    return {
        "group": group,
        "dueAt": due,
        "dueSoon": _due_soon(due, now_ms),
        "timeZone": row["timezone"] if row else None,
        "days": [day] if day else [],
        "sessionKind": _session_kind(row, "group"),
        "people": [{"playerId": _text(player.get("playerId")), "name": _text(player.get("name")) or ""}],
        "amount": {"text": format_money(price), "cents": price},
        "reason": None,
        "note": card.get("changedNote"),
        "allowed": allowed,
        "change": card,
        "level": player.get("level"),
        "levelNeeds": player.get("levelNote"),
        "spotsLeft": klass.get("spotsLeft"),
        "sentAt": card.get("requestedAt"),
        "payee": None,
    }


def lesson_fields(card: dict[str, Any], bookings: dict[str, dict[str, Any]], now_ms: int) -> TodoFields:
    allowed = list(card.get("allowed") or [])
    coach = bool(set(allowed) & COACH_LESSON_VERBS)
    state = card.get("state")
    if state == "open" and coach:
        group: TodoGroup = "reply"
    elif state in ("open", "waitlisted"):
        group = "tasks"
    else:
        group = "done"
    invite = card.get("invite") or {}
    row = bookings.get(_text(invite.get("bookingId")) or "") if invite.get("bookingId") else None
    day = _day(invite.get("startsAt"), _zone(row["timezone"] if row else None)) if invite.get("startsAt") else None
    player = card.get("player") or {}
    price = card.get("priceCents") or 0
    kind = card.get("kind")
    return {
        "group": group,
        "dueAt": None,
        "dueSoon": False,
        "timeZone": row["timezone"] if row else None,
        "days": [{**day, "changed": False}] if day else [],
        "sessionKind": "lesson" if kind == "private" else ("hitting" if kind == "hitting" else None),
        "people": [{"playerId": _text(player.get("playerId")), "name": _text(player.get("name")) or ""}],
        "amount": {"text": format_money(price), "cents": price},
        "reason": None,
        "note": None,
        "allowed": allowed,
        "change": card,
        "level": player.get("level"),
        "levelNeeds": None,
        "spotsLeft": None,
        "sentAt": card.get("requestedAt"),
        "payee": None,
    }


def offer_fields(card: dict[str, Any], sessions: dict[str, dict[str, Any]], now_ms: int) -> TodoFields:
    state = card.get("state")
    group: TodoGroup = "reply" if state == "offered" else ("tasks" if state == "waiting" else "done")
    due = card.get("offerExpiresAt") if state == "offered" else None
    row = sessions.get(_text(card.get("sessionId")) or "")
    day = _day(card.get("startsAt"), _zone(row["timezone"] if row else None))
    player = card.get("player") or {}
    price = card.get("priceCents") or 0
    return {
        "group": group,
        "dueAt": due,
        "dueSoon": _due_soon(due, now_ms),
        "timeZone": row["timezone"] if row else None,
        "days": [{**day, "changed": False}] if day else [],
        "sessionKind": _session_kind(row, "group"),
        "people": [{"playerId": _text(player.get("playerId")), "name": _text(player.get("name")) or ""}],
        "amount": {"text": format_money(price), "cents": price},
        "reason": None,
        "note": None,
        "allowed": list(card.get("allowed") or []),
        "change": card,
        "level": None,
        "levelNeeds": None,
        "spotsLeft": None,
        "sentAt": None,
        "payee": None,
    }


def attendance_fields(card: dict[str, Any], found: SessionAttendance | None, sessions: dict[str, dict[str, Any]]) -> TodoFields:
    row = sessions.get(_text(card.get("sessionId")) or "")
    day = _day(row["startsAt"], _zone(row["timezone"])) if row else None
    changeable = found["changeable"] if found else False
    return {
        "group": "tasks",
        "dueAt": None,
        "dueSoon": False,
        "timeZone": row["timezone"] if row else None,
        "days": [{**day, "changed": False}] if day else [],
        "sessionKind": _session_kind(row),
        "people": [{"playerId": _text(p["playerId"]), "name": _text(p["name"]) or ""} for p in (found["players"] if found else [])],
        "amount": None,
        "reason": None,
        "note": None,
        "allowed": ["save"] if changeable else [],
        "change": card,
        "level": None,
        "levelNeeds": None,
        "spotsLeft": None,
        "sentAt": None,
        "payee": None,
    }


def _bill_due(row: dict[str, Any]) -> datetime | None:
    failed = row["failedAt"] is not None
    base = row["startsAt"] if row["method"] == "cash" and not failed else (row["dueAt"] or row["startsAt"])
    return due_after_failure(base, row["failedAt"]) if base else None


def bill_fields(
    card: dict[str, Any], bookings: dict[str, dict[str, Any]], regs: dict[str, dict[str, Any]], users: dict[str, dict[str, Any]], now_ms: int
) -> TodoFields:
    side = card.get("side")
    group: str = "confirm" if side == "receive" else ("done" if card.get("state") == "sent" else "pay")
    people: list[TodoPerson] = []
    days: list[TodoDay] = []
    dues: list[datetime] = []
    kinds: list[TodoSessionKind] = []
    dated: list[tuple[datetime, str]] = []
    for scope, mid, member in bill_members(card):
        if scope == "booking" and mid in bookings:
            b = bookings[mid]
            people.append({"playerId": _text(b["playerId"]), "name": _text(b["playerName"]) or ""})
            day = _day(b["startsAt"], _zone(b["timezone"]))
            if day:
                days.append(day)
            at = _at(b["startsAt"])
            if at:
                dated.append((at, b["timezone"]))
            due = _bill_due(b)
            if due:
                dues.append(due)
            kind = KIND_OF.get(b["kind"])
            if kind:
                kinds.append(kind)
        elif scope == "registration" and mid in regs:
            r = regs[mid]
            people.append({"playerId": _text(r["playerId"]), "name": _text(r["playerName"]) or ""})
            for raw in r["dates"] or []:
                try:
                    d = date.fromisoformat(raw)
                except ValueError:
                    continue
                days.append({"date": d.isoformat(), "label": f"{d:%a}, {d:%b} {d.day}", "changed": False})
            first = _at(r["firstAt"])
            if first:
                dated.append((first, r["timezone"]))
            if r["dueAt"]:
                dues.append(r["dueAt"] if r["dueAt"].tzinfo else r["dueAt"].replace(tzinfo=UTC))
            kinds.append("tournament" if r["eventKind"] == "match" else "camp")
        elif scope == "purchase" and member.get("ownerName"):
            people.append({"playerId": None, "name": _text(member.get("ownerName")) or ""})
    member = card.get("member") or {}
    user = users.get(_text(member.get("counterpartUserId")) or _text(card.get("counterpartUserId")) or "")
    payee: Any = None
    if user:
        payee = {"name": user["displayName"], "photoUrl": user["avatarUrl"]}
    elif card.get("person"):
        payee = {"name": card["person"], "photoUrl": None}
    cents = card.get("amountCents")
    due = _iso(min(dues)) if dues else None
    zone = min(dated)[1] if dated else (user["providerTz"] if user else None)
    return {
        "group": group,
        "dueAt": due,
        "dueSoon": _due_soon(due, now_ms),
        "timeZone": zone,
        "days": days,
        "sessionKind": kinds[0] if kinds else None,
        "people": people,
        "amount": {"text": format_money(cents), "cents": cents} if isinstance(cents, int) else None,
        "reason": None,
        "note": None,
        "allowed": _keys(card.get("actions")),
        "change": card,
        "level": None,
        "levelNeeds": None,
        "spotsLeft": None,
        "sentAt": None,
        "payee": payee,
    }
