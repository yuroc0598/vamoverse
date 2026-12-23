import re
import secrets
from datetime import datetime
from urllib.parse import quote

from app.core import clock, settings
from app.core.db import Db, maybe_one
from app.core.ratelimit import consume
from app.domains.bookings.service.links import booking_url
from app.domains.calendar.repo import feed as repo
from app.domains.calendar.types import CalendarFeed, FeedResolution, Item
from app.domains.events.service.links import registration_url
from app.domains.notifications.service.ics import ics_text

FEED_FETCHES_PER_HOUR = 120
FEED_MISSES_PER_HOUR = 20

_TOKEN_RE = re.compile(r"\A[A-Za-z0-9_-]{32,}\Z")


def new_token() -> str:
    return secrets.token_urlsafe(32)


def urls(token: str, created_at: datetime) -> CalendarFeed:
    https_url = f"{settings.app_url()}/api/calendar/{token}.ics"
    webcal_url = re.sub(r"\Ahttps?:", "webcal:", https_url)
    return {
        "httpsUrl": https_url,
        "webcalUrl": webcal_url,
        "googleUrl": f"https://calendar.google.com/calendar/r?cid={quote(webcal_url, safe="-_.!~*'()")}",
        "createdAt": created_at,
    }


async def calendar_feed(db: Db, user_id: str) -> CalendarFeed:
    await db.query(repo.INSERT_FEED, [user_id, new_token()])
    row = await maybe_one(db, repo.SELECT_FEED, [user_id])
    assert row is not None
    return urls(row["token"], row["createdAt"])


async def reset_calendar_feed(db: Db, user_id: str) -> CalendarFeed:
    token = new_token()
    await db.query(repo.RESET_FEED, [user_id, token])
    return urls(token, clock.now())


async def feed_owner(db: Db, token: str) -> str | None:
    if not _TOKEN_RE.search(token):
        return None
    row = await maybe_one(db, repo.TOUCH_FEED, [token])
    return row["userId"] if row else None


async def resolve_feed_request(db: Db, token: str, ip: str | None) -> FeedResolution:
    return await limit_feed_request(db, await feed_owner(db, token), ip)


async def limit_feed_request(db: Db, user_id: str | None, ip: str | None) -> FeedResolution:
    if user_id:
        return {"status": "ok", "userId": user_id} if await consume(db, f"calendar:{user_id}", FEED_FETCHES_PER_HOUR, 3600) else {"status": "limited"}
    return (
        {"status": "missing"}
        if await consume(db, f"calendar-miss:{ip if ip is not None else 'unknown'}", FEED_MISSES_PER_HOUR, 3600)
        else {"status": "limited"}
    )


async def feed_items(db: Db, user_id: str) -> list[Item]:
    items: list[Item] = []
    for s in await db.query(repo.TEACHING, [user_id]):
        items.append(
            {
                "uid": f"session-{s['id']}",
                "title": s["title"],
                "startsAt": s["startsAt"],
                "endsAt": s["endsAt"],
                "cancelled": s["status"] == "cancelled",
                "location": s["location"],
                "description": f"Booked: {s['names']}" if s["names"] else "No one booked yet",
                "url": f"{settings.app_url()}/sessions/{s['id']}",
            }
        )
    for d in await db.query(repo.hosting_sql(), [user_id]):
        items.append(
            {
                "uid": f"eventday-{d['id']}",
                "title": d["title"],
                "startsAt": d["startsAt"],
                "endsAt": d["endsAt"],
                "cancelled": d["cancelled"],
                "location": d["location"],
                "description": f"{d['signedUp']} signed up",
                "url": f"{settings.app_url()}/events/{d['eventId']}",
            }
        )
    for b in await db.query(repo.BOOKED, [user_id]):
        items.append(
            {
                "uid": f"booking-{b['id']}",
                "title": f"{b['title']} · {b['coach']}",
                "startsAt": b["startsAt"],
                "endsAt": b["endsAt"],
                "cancelled": b["cancelled"],
                "location": b["location"],
                "description": b["player"],
                "url": booking_url(b["id"]),
            }
        )
    for r in await db.query(repo.signed_up_sql(), [user_id]):
        items.append(
            {
                "uid": f"signup-{r['id']}-{r['dayId']}",
                "title": r["title"],
                "startsAt": r["startsAt"],
                "endsAt": r["endsAt"],
                "cancelled": r["cancelled"],
                "location": r["location"],
                "description": r["player"],
                "url": registration_url(r["id"]),
            }
        )
    items.sort(key=lambda i: clock.ms(i["startsAt"]))
    return items


def stamp(date: datetime) -> str:
    s = clock.iso(date)
    s = s.replace("-", "").replace(":", "")
    return re.sub(r"\.\d{3}", "", s)


def fold(line: str) -> str:
    units: list[str] = []
    for ch in line:
        code = ord(ch)
        if code > 0xFFFF:
            code -= 0x10000
            units += [chr(0xD800 + (code >> 10)), chr(0xDC00 + (code & 0x3FF))]
        else:
            units.append(ch)
    lines = []
    for i in range(0, len(units), 73):
        part = units[i : i + 73]
        chars: list[str] = []
        j = 0
        while j < len(part):
            pair = part[j + 1] if j + 1 < len(part) else ""
            if 0xD800 <= ord(part[j]) <= 0xDBFF and pair and 0xDC00 <= ord(pair) <= 0xDFFF:
                chars.append(chr(0x10000 + ((ord(part[j]) - 0xD800) << 10) + (ord(pair) - 0xDC00)))
                j += 2
            else:
                chars.append(part[j])
                j += 1
        lines.append(f"{'' if i == 0 else ' '}{''.join(chars)}")
    return "\r\n".join(lines)


def render_feed(items: list[Item], name: str) -> str:
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Vamoverse//Calendar feed//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{ics_text(f'Vamoverse · {name}')}",
        "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
        "X-PUBLISHED-TTL:PT1H",
    ]
    now = stamp(clock.now())
    for i in items:
        summary = f"{'Cancelled: ' if i['cancelled'] else ''}{i['title']}"
        lines += [
            "BEGIN:VEVENT",
            f"UID:{i['uid']}@vamoverse.app",
            f"DTSTAMP:{now}",
            f"DTSTART:{stamp(i['startsAt'])}",
            f"DTEND:{stamp(i['endsAt'])}",
            f"SUMMARY:{ics_text(summary)}",
        ]
        if i["location"]:
            lines.append(f"LOCATION:{ics_text(i['location'])}")
        lines += [
            f"DESCRIPTION:{ics_text(i['description'] + chr(10) + i['url'])}",
            f"URL:{i['url']}",
            f"STATUS:{'CANCELLED' if i['cancelled'] else 'CONFIRMED'}",
            "END:VEVENT",
        ]
    lines.append("END:VCALENDAR")
    return "\r\n".join(fold(line) for line in lines) + "\r\n"
