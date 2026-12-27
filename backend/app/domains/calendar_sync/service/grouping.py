from typing import Any

from app.core import settings
from app.core.db import Db
from app.core.text import split_words
from app.domains.calendar.service import feed as feeds
from app.domains.calendar.types import Item
from app.domains.calendar_sync.repo import sync as repo
from app.domains.calendar_sync.types import SyncEntry


def first_name(full: str) -> str:
    words = split_words(full)
    return words[0] if words else full


def join_names(names: list[str]) -> str:
    if len(names) < 2:
        return names[0] if names else ""
    if len(names) == 2:
        return f"{names[0]} and {names[1]}"
    return f"{', '.join(names[:-1])} and {names[-1]}"


def _ordered_kids(pairs: list[tuple[Item, Any]]) -> list[tuple[Item, Any]]:
    return sorted([pair for pair in pairs if not pair[1]["self"]], key=lambda pair: (pair[1]["playerCreatedAt"], pair[1]["playerId"]))


def _teach_entries(teaching: list[Item], teach_parts: dict[str, Any]) -> list[SyncEntry]:
    out: list[SyncEntry] = []
    for i in teaching:
        part = teach_parts.get(i["uid"].removeprefix("session-"), {})
        students = part.get("students", [])
        private = part.get("kind") == "private"
        title = f"{i['title']} · {students[0]}" if private and len(students) == 1 else i["title"]
        out.append(
            {
                "uid": i["uid"],
                "title": title,
                "startsAt": i["startsAt"],
                "endsAt": i["endsAt"],
                "location": i["location"],
                "text": i["description"],
                "url": i["url"],
                "cancelled": i["cancelled"],
            }
        )
    return out


def _host_entries(hosting: list[Item], day_parts: dict[str, Any]) -> list[SyncEntry]:
    out: list[SyncEntry] = []
    for i in hosting:
        day = day_parts.get(i["uid"].removeprefix("eventday-"), {})
        title = i["title"] if not day or day["dayCount"] < 2 else f"{i['title']} day {day['dayNumber']}"
        out.append(
            {
                "uid": i["uid"],
                "title": title,
                "startsAt": i["startsAt"],
                "endsAt": i["endsAt"],
                "location": i["location"],
                "text": i["description"],
                "url": i["url"],
                "cancelled": i["cancelled"],
            }
        )
    return out


def _booked_entries(by_session: dict[str, list[tuple[Item, Any]]]) -> list[SyncEntry]:
    out: list[SyncEntry] = []
    for sid, pairs in by_session.items():
        first, offering, coach = pairs[0][0], pairs[0][1]["offering"], pairs[0][1]["coach"]
        url = f"{settings.app_url()}/sessions/{sid}"
        kids, selves = _ordered_kids(pairs), [(i, p) for i, p in pairs if p["self"]]
        if kids:
            active = [first_name(p["player"]) for i, p in kids if not i["cancelled"]]
            joined = join_names(active if active else [first_name(p["player"]) for _, p in kids])
            out.append(
                {
                    "uid": f"family-session-{sid}",
                    "title": f"{joined} · {offering}",
                    "startsAt": first["startsAt"],
                    "endsAt": first["endsAt"],
                    "location": first["location"],
                    "text": f"{joined}\nCoach {coach}",
                    "url": url,
                    "cancelled": not active,
                }
            )
        if selves:
            active = [(i, p) for i, p in selves if not i["cancelled"]]
            text = (active[0][0] if active else selves[0][0])["description"]
            out.append(
                {
                    "uid": f"self-session-{sid}",
                    "title": f"{offering} · {coach}",
                    "startsAt": first["startsAt"],
                    "endsAt": first["endsAt"],
                    "location": first["location"],
                    "text": text,
                    "url": url,
                    "cancelled": not active,
                }
            )
    return out


def _signed_entries(by_day: dict[str, list[tuple[Item, Any]]], day_parts: dict[str, Any]) -> list[SyncEntry]:
    out: list[SyncEntry] = []
    for did, pairs in by_day.items():
        first = pairs[0][0]
        day = day_parts.get(did, {})
        base = first["title"] if not day or day["dayCount"] < 2 else f"{first['title']} day {day['dayNumber']}"
        url = f"{settings.app_url()}/events/{day['eventId']}" if day else first["url"]
        kids, selves = _ordered_kids(pairs), [(i, p) for i, p in pairs if p["self"]]
        if kids:
            active = [first_name(p["player"]) for i, p in kids if not i["cancelled"]]
            joined = join_names(active if active else [first_name(p["player"]) for _, p in kids])
            out.append(
                {
                    "uid": f"family-day-{did}",
                    "title": f"{joined} · {base}",
                    "startsAt": first["startsAt"],
                    "endsAt": first["endsAt"],
                    "location": first["location"],
                    "text": joined,
                    "url": url,
                    "cancelled": not active,
                }
            )
        if selves:
            active = [(i, p) for i, p in selves if not i["cancelled"]]
            text = (active[0][0] if active else selves[0][0])["description"]
            out.append(
                {
                    "uid": f"self-day-{did}",
                    "title": base,
                    "startsAt": first["startsAt"],
                    "endsAt": first["endsAt"],
                    "location": first["location"],
                    "text": text,
                    "url": url,
                    "cancelled": not active,
                }
            )
    return out


async def sync_entries(db: Db, user_id: str) -> list[SyncEntry]:
    items = await feeds.feed_items(db, user_id)
    teaching = [i for i in items if i["uid"].startswith("session-")]
    hosting = [i for i in items if i["uid"].startswith("eventday-")]
    booked = [i for i in items if i["uid"].startswith("booking-")]
    signed = [i for i in items if i["uid"].startswith("signup-")]
    teach_parts = {r["sessionId"]: r for r in await db.query(repo.GROUP_TEACHING, [[i["uid"].removeprefix("session-") for i in teaching]])}
    day_ids = [i["uid"].removeprefix("eventday-") for i in hosting] + [i["uid"].removeprefix("signup-").partition("-")[2] for i in signed]
    day_parts = {r["dayId"]: r for r in await db.query(repo.GROUP_DAYS, [day_ids])}
    book_parts = {r["id"]: r for r in await db.query(repo.GROUP_BOOKINGS, [user_id, [i["uid"].removeprefix("booking-") for i in booked]])}
    reg_parts = {r["id"]: r for r in await db.query(repo.GROUP_SIGNUPS, [user_id, [i["uid"].removeprefix("signup-").partition("-")[0] for i in signed]])}
    by_session: dict[str, list[tuple[Item, Any]]] = {}
    for i in booked:
        part = book_parts.get(i["uid"].removeprefix("booking-"))
        if part is not None:
            by_session.setdefault(part["sessionId"], []).append((i, part))
    by_day: dict[str, list[tuple[Item, Any]]] = {}
    for i in signed:
        part = reg_parts.get(i["uid"].removeprefix("signup-").partition("-")[0])
        if part is not None:
            by_day.setdefault(i["uid"].removeprefix("signup-").partition("-")[2], []).append((i, part))
    return _teach_entries(teaching, teach_parts) + _host_entries(hosting, day_parts) + _booked_entries(by_session) + _signed_entries(by_day, day_parts)
