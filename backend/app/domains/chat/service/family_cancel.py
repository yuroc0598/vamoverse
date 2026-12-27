from __future__ import annotations

import hashlib
from datetime import datetime
from typing import Any

from app.core.db import Db, maybe_one
from app.domains.chat.repo import cancels as repo
from app.domains.chat.service.threads import direct_thread, name_of
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import PostUpdateInput
from app.shared.names import first_name
from app.shared.time_base import parse, zone_info


def _possessor(names: list[str]) -> str:
    if len(names) == 1:
        return f"{names[0]}’s"
    return f"{' and '.join(names)}’s"


def _at(starts: datetime | str, tz: str) -> str:
    zoned = parse(starts).astimezone(zone_info(tz))
    day = zoned.strftime("%a, %b %-d")
    hour = zoned.hour % 12 or 12
    clock = f"{hour}" if zoned.minute == 0 else f"{hour}:{zoned.minute:02d}"
    return f"{day} at {clock} {'AM' if zoned.hour < 12 else 'PM'}"


def _when_all(starts: list[datetime | str], tz: str) -> str:
    days = sorted({parse(s).astimezone(zone_info(tz)).date() for s in starts})
    if not days:
        return ""
    if len(days) == 1:
        return _at(starts[0], tz)
    if len(days) >= 5:
        first = days[0].strftime("%b %-d")
        last = days[-1].strftime("%b %-d")
        return f"{len(days)} dates, {first} to {last}"
    parts: list[str] = []
    run: list[Any] = []
    for day in [*days, None]:
        if day is not None and run and (day - run[-1]).days == 1 and day.strftime("%b") == run[0].strftime("%b"):
            run.append(day)
        else:
            if len(run) > 1:
                parts.append(f"{run[0].strftime('%b')} {run[0].day}–{run[-1].day}")
            elif run:
                parts.append(run[0].strftime("%b %-d"))
            run = [day] if day is not None else []
    if len(parts) == 1:
        return parts[0]
    return f"{', '.join(parts[:-1])} and {parts[-1]}"


def _items(first: dict[str, Any], rows: list[dict[str, Any]], players: dict[str, str], camp: bool = False) -> tuple[str, str]:
    names = list(dict.fromkeys(players[r["playerId"]] for r in rows if r["playerId"] in players))
    own = len(rows) == 1 and rows[0]["player_user"] == rows[0]["familyUserId"]
    if camp or first.get("kind") == "group":
        if own:
            return f"the spot in {first['title']}", f"your spot in {first['title']}"
        possessor = _possessor(names)
        return f"{possessor} spot in {first['title']}", f"{possessor} spot in {first['title']}"
    noun = "paid hitting" if first.get("kind") == "hitting" else "private lesson"
    if own:
        return f"the {noun}", f"your {noun}"
    possessor = _possessor(names)
    return f"{possessor} {noun}", f"{possessor} {noun}"


async def post_family_cancelled(t: Db, booking_ids: list[str], reason: dict[str, Any] | None = None) -> dict[str, list[str]]:
    rows = await t.query(repo.CANCEL_BOOKINGS, [booking_ids]) if booking_ids else []
    return await _post_cancelled(t, rows, "booking", None, reason)


async def post_camp_cancelled(t: Db, day_id: str | None, registration_ids: list[str], reason: dict[str, Any] | None = None) -> dict[str, list[str]]:
    rows = await t.query(repo.CANCEL_REGS, [registration_ids]) if registration_ids else []
    day = await maybe_one(t, repo.CANCEL_DAY, [day_id]) if day_id else None
    return await _post_cancelled(t, rows, "registration", day["starts_at"] if day else None, reason)


async def _post_cancelled(t: Db, rows: list[Any], subject: str, day_start: Any | None, reason: dict[str, Any] | None) -> dict[str, list[str]]:
    if not rows:
        return {"chats": []}
    players = {r["playerId"]: first_name(r["playerName"]) for r in rows if r["playerId"]}
    chats: list[str] = []
    families: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        families.setdefault(row["familyUserId"], []).append(row)
    for family, mine in families.items():
        mine.sort(key=lambda r: (r["birth_year"] or 9999, r["playerName"]))
        first = mine[0] if subject == "registration" else min(mine, key=lambda r: r["startsAt"])
        provider = first["providerId"]
        who = first_name(await name_of(t, family))
        item, item_self = _items(first, mine, players, subject == "registration")
        if day_start is not None:
            when = _at(day_start, first["timezone"])
        elif subject == "registration":
            starts = await t.query(repo.REG_DAY_STARTS, [[r["id"] for r in mine]])
            when = _when_all([s["starts_at"] for s in starts], first["timezone"])
        else:
            when = _when_all([r["startsAt"] for r in mine], first["timezone"])
        params: dict[str, str] = {"who": who, "item": item, "itemSelf": item_self, "when": when, "whoId": family}
        if reason and reason.get("label"):
            params["detail"] = reason["label"] if not reason.get("note") else f"{reason['label']} · {reason['note']}"
        key = hashlib.sha1(f"{day_start.isoformat() if day_start is not None else 'whole'}:{','.join(sorted(r['id'] for r in mine))}".encode()).hexdigest()[:16]
        thread_id = await direct_thread(t, provider, family)
        if thread_id is None:
            continue
        payload: PostUpdateInput = {
            "kind": "booking_cancelled_family",
            "eventKey": f"booking_cancelled_family:{first['id']}:{key}",
            "actor": "family",
            "target": {"direct": {"providerId": provider, "familyUserId": family}},
            "params": params,
            "subject": {"type": subject, "id": first["id"]},  # type: ignore[typeddict-item]
        }
        await post_update(t, payload)
        chats.append(thread_id)
    return {"chats": chats}
