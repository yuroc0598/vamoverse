from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import TYPE_CHECKING, Any, Literal

from app.core.db import Db
from app.domains.bookings.repo.status import OPEN_SQL
from app.domains.bookings.service.links import booking_path
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.direct import sends_back_text
from app.domains.schedule.repo import series_notice as repo
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.schedule.types import Family

DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]


def days_text(weekdays: list[int], plural: bool) -> str:
    names = [f"{DAY_NAMES[d]}{'s' if plural else ''}" for d in weekdays]
    if len(names) <= 1:
        return "".join(names)
    return f"{', '.join(names[:-1])} and {names[-1]}"


def clock_text(time: str) -> str:
    h, m = (int(x) for x in time.split(":")[:2])
    return f"{h % 12 or 12}{f':{m:02d}' if m else ''} {'AM' if h < 12 else 'PM'}"


def lessons_noun(kind: Literal["private", "semi_private", "group", "hitting"]) -> str:
    return f"{fmt.kind_noun(kind)}s"


def whose(who: Mapping[str, Any]) -> str:
    return "Your" if who["you"] else f"{who['name']}’s"


async def series_from(t: Db, session_ids: list[str], time_zone: str) -> str | None:
    rows = await t.query(repo.FIRST_START_SQL, [session_ids])
    first = rows[0] if rows else None
    if first is None or first["startsAt"] is None:
        return None
    return ttime.format_date_time(first["startsAt"], time_zone, {"hour": None, "minute": None})


async def notify_series(
    t: Db, session_ids: list[str], kind: str, title: Callable[..., Any], body: str, tag: str, extra: Callable[..., Any] | None = None
) -> list[str]:
    if not session_ids:
        return []
    bookers = await t.query(repo.notify_bookers_sql(OPEN_SQL), [session_ids])
    for b in bookers:
        extra_text = await extra(b["userId"]) if extra else ""
        await _re_notice(
            t,
            {
                "userId": b["userId"],
                "kind": kind,
                "title": title({"you": bool(b["you"]), "name": first_name(b["name"]) or b["name"], "pending": b["pending"], "count": b["count"]}),
                "body": " ".join([x for x in [extra_text, body] if x]),
                "link": booking_path(b["bookingId"]),
                "tag": tag,
            },
        )
    return [b["userId"] for b in bookers]


async def families_of(t: Db, session_ids: list[str]) -> list[Family]:
    if not session_ids:
        return []
    rows = await t.query(repo.families_sql(OPEN_SQL), [session_ids])
    by_user: dict[str, Family] = {}
    for r in rows:
        f = by_user.get(r["userId"])
        if f is None:
            new: Family = {
                "userId": r["userId"],
                "bookingIds": [],
                "you": bool(r["you"]),
                "name": first_name(r["name"]) or r["name"],
                "providerName": r["providerName"],
            }
            by_user[r["userId"]] = new
            f = new
        f["bookingIds"].append(r["bookingId"])
    return list(by_user.values())


async def money_back_line(t: Db, family: Family) -> str:
    card = await t.query(repo.CARD_BACK_SQL, [family["bookingIds"]])
    outside = await t.query(repo.OUTSIDE_BACK_SQL, [family["bookingIds"]])
    parts = []
    if card[0]["cents"] > 0:
        parts.append(f"{fmt.format_money(card[0]['cents'])} is being refunded to your card.")
    if outside[0]["cents"] > 0:
        parts.append(sends_back_text(family["providerName"], outside[0]["cents"], outside[0]["method"]))
    return " ".join(parts)


async def names_of(t: Db, user_ids: dict[str, Any]) -> list[str]:
    ids = list(dict.fromkeys(user_ids))
    if not ids:
        return []
    return [r["name"] for r in await t.query(repo.NAMES_SQL, [ids])]


async def notify_families(t: Db, families: list[Family], kind: str, title: Callable[..., Any], body: Callable[..., Any], tag: str) -> None:
    for f in families:
        await _re_notice(
            t, {"userId": f["userId"], "kind": kind, "title": title(f), "body": await body(f), "link": booking_path(f["bookingIds"][0]), "tag": tag}
        )


async def _re_notice(t: Db, n: dict[str, Any]) -> None:
    dedupe_key = f"series:{n['tag']}:{n['userId']}"
    await t.query(repo.DELETE_NOTICE_SQL, [dedupe_key])
    await enqueue(t, {"userId": n["userId"], "kind": n["kind"], "title": n["title"], "body": n["body"], "link": n["link"], "dedupeKey": dedupe_key})
