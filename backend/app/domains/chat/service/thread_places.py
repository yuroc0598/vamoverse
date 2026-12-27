from __future__ import annotations

from datetime import UTC, datetime
from functools import cmp_to_key
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.visibility import readable_lines, readable_lines_many
from app.domains.chat.repo import thread_dates as repo
from app.domains.chat.repo.threads import PROVIDERS_OF
from app.domains.chat.service.class_texts import LOCATION_KIND_LABELS
from app.domains.chat.service.threads import require_member
from app.domains.chat.types import Convo, ThreadCourt, ThreadLocation
from app.domains.coaches.service import courts as coach_courts
from app.domains.students.service.blocks import either_blocked
from app.shared import time as ttime
from app.shared.time_base import zone_info
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


def as_dt(value: datetime | str) -> datetime:
    at = value if isinstance(value, datetime) else datetime.fromisoformat(value)
    return at if at.tzinfo else at.replace(tzinfo=UTC)


def _parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value)


def _place(
    out: dict[str, ThreadLocation],
    item_id: str,
    title: str | None,
    starts_at: datetime,
    ends_at: datetime,
    timezone: str,
    geo: tuple[float | None, float | None],
    detail: tuple[str | None, str | None],
) -> None:
    lat, lng = geo
    address, session = detail
    if not title or lat is None or lng is None or item_id in out:
        return
    out[item_id] = ThreadLocation(
        id=item_id,
        title=title,
        startsAt=clock.iso(starts_at),
        endsAt=clock.iso(ends_at),
        timezone=timezone,
        lat=lat,
        lng=lng,
        address=address or None,
        session=session,
    )


def _session_line(label: str, starts_at: datetime, timezone: str) -> str:
    zoned = as_dt(starts_at).astimezone(zone_info(timezone))
    shown = zoned.hour % 12 or 12
    period = "AM" if zoned.hour < 12 else "PM"
    day = ttime.format_date_time(starts_at, timezone, {"hour": None, "minute": None})
    time = str(shown) if zoned.minute == 0 else f"{shown}:{zoned.minute:02d}"
    return f"{label}, {day}, {time} {period}"


def _court_key(court_id: str | None, title: str | None, lat: float | None, lng: float | None) -> str:
    if court_id:
        return f"court:{court_id}"
    return f"geo:{lat},{lng}|{title}"


async def _direct_places(db: Db, actor: Actor, convo: Convo, now: datetime, out: dict[str, ThreadLocation], seen: set[str], keys: dict[str, str]) -> None:
    if convo["kind"] == "direct" and convo["providerId"]:
        family = convo["directUserId"]
        if family is None:
            row: Any = await maybe_one(
                db,
                repo.DIRECT_FALLBACK_MEMBER,
                [convo["id"], actor["userId"], convo["providerUserId"] or ""],
            )
            family = row["id"] if row else None
        if family:
            sess = await db.query(
                repo.DIRECT_SESSIONS_SQL,
                [convo["providerId"], now, family],
            )
            for r in sess:
                key = _court_key(r["courtId"], r["title"], r["scLat"] if r["courtId"] else r["cLat"], r["scLng"] if r["courtId"] else r["cLng"])
                if key in seen:
                    continue
                seen.add(key)
                keys[r["id"]] = key
                _place(
                    out,
                    r["id"],
                    r["title"],
                    r["startsAt"],
                    r["endsAt"],
                    r["timezone"],
                    (r["scLat"] if r["courtId"] else r["cLat"], r["scLng"] if r["courtId"] else r["cLng"]),
                    (
                        r["scAddress"] if r["courtId"] else r["cAddress"],
                        _session_line(LOCATION_KIND_LABELS[r["kind"]], r["startsAt"], r["timezone"]),
                    ),
                )
            days = await db.query(
                repo.EVENT_DAY_ROWS,
                [convo["providerId"], now, family],
            )
            for r in days:
                key = _court_key(r.get("courtId"), r["title"], r["lat"], r["lng"])
                if key in seen:
                    continue
                seen.add(key)
                keys[r["id"]] = key
                _place(
                    out,
                    r["id"],
                    r["title"],
                    r["startsAt"],
                    r["endsAt"],
                    r["timezone"],
                    (r["lat"], r["lng"]),
                    (r["address"], _session_line(r["eventTitle"], r["startsAt"], r["timezone"])),
                )


async def _session_places(
    db: Db, actor: Actor, convo: Convo, now: datetime, is_coach: bool, out: dict[str, ThreadLocation], seen: set[str], keys: dict[str, str]
) -> None:
    if convo["sessionId"] or convo["offeringId"]:
        rows = await db.query(
            repo.SESSION_ROWS,
            [convo["sessionId"], convo["offeringId"], now],
        )
        if is_coach:
            enrolled = (
                {
                    r["id"]
                    for r in await db.query(
                        repo.ENROLLED_SESSIONS,
                        [[r["id"] for r in rows]],
                    )
                }
                if rows
                else set()
            )
        else:
            enrolled = (
                {
                    r["id"]
                    for r in await db.query(
                        repo.ENROLLED_SESSIONS_SQL,
                        [[r["id"] for r in rows], actor["userId"]],
                    )
                }
                if rows
                else set()
            )
        for r in rows:
            if r["id"] not in enrolled:
                continue
            key = _court_key(r["courtId"], r["title"], r["scLat"] if r["courtId"] else r["cLat"], r["scLng"] if r["courtId"] else r["cLng"])
            if key in seen:
                continue
            seen.add(key)
            keys[r["id"]] = key
            _place(
                out,
                r["id"],
                r["title"],
                r["startsAt"],
                r["endsAt"],
                r["timezone"],
                (r["scLat"] if r["courtId"] else r["cLat"], r["scLng"] if r["courtId"] else r["cLng"]),
                (
                    r["scAddress"] if r["courtId"] else r["cAddress"],
                    _session_line(LOCATION_KIND_LABELS[r["kind"]], r["startsAt"], r["timezone"]),
                ),
            )


async def _event_places(
    db: Db, actor: Actor, convo: Convo, now: datetime, is_coach: bool, out: dict[str, ThreadLocation], seen: set[str], keys: dict[str, str]
) -> None:
    if convo["eventId"]:
        rows = await db.query(
            repo.EVENT_ROWS,
            [convo["eventId"], now],
        )
        cover = "d.id = ANY(COALESCE(r.day_ids, o.day_ids))"
        if is_coach:
            enrolled = (
                {
                    r["id"]
                    for r in await db.query(
                        repo.enrolled_days_coach_sql(cover),
                        [[r["id"] for r in rows]],
                    )
                }
                if rows
                else set()
            )
        else:
            enrolled = (
                {
                    r["id"]
                    for r in await db.query(
                        repo.enrolled_days_sql(cover),
                        [[r["id"] for r in rows], actor["userId"]],
                    )
                }
                if rows
                else set()
            )
        for r in rows:
            if r["id"] in enrolled:
                key = _court_key(r.get("courtId"), r["title"], r["lat"], r["lng"])
                if key in seen:
                    continue
                seen.add(key)
                keys[r["id"]] = key
                _place(
                    out,
                    r["id"],
                    r["title"],
                    r["startsAt"],
                    r["endsAt"],
                    r["timezone"],
                    (r["lat"], r["lng"]),
                    (r["address"], _session_line(r["eventTitle"], r["startsAt"], r["timezone"])),
                )


def _same_place(name: str, lat: float, lng: float, address: str | None, shown: list[ThreadLocation]) -> bool:
    for loc in shown:
        if loc["title"] != name:
            continue
        if loc["lat"] is not None and loc["lng"] is not None:
            if (lat, lng) == (loc["lat"], loc["lng"]):
                return True
        elif address and loc["address"] and address == loc["address"]:
            return True
    return False


async def _home_courts(
    db: Db, actor_id: str, convo: Convo, placed: set[str], now: datetime, shown: list[ThreadLocation], dated: dict[str, ThreadLocation]
) -> list[ThreadLocation]:
    owners: list[tuple[str, str]] = [(convo["providerId"], convo["providerUserId"])] if convo["providerId"] and convo["providerUserId"] else []
    if not owners and convo["pairUsers"]:
        found = await db.query(PROVIDERS_OF, [convo["pairUsers"][0], convo["pairUsers"][1]])
        owners = [(r["providerId"], r["userId"]) for r in found]
    lines = await readable_lines_many(db, actor_id, [user_id for _, user_id in owners]) if owners else {}
    coords: dict[tuple[float, float], str] = {}
    for loc in dated.values():
        if loc["address"] and loc["lat"] is not None and loc["lng"] is not None:
            coords.setdefault((loc["lat"], loc["lng"]), loc["address"])
    out: list[ThreadLocation] = []
    for provider_id, user_id in owners:
        if not lines.get(user_id, {}).get("homeCourts", True):
            continue
        courts = await coach_courts.list_courts(db, provider_id, active_only=True, order="manual")
        for c in courts:
            if c["address"] and c["latitude"] is not None and c["longitude"] is not None:
                coords.setdefault((c["latitude"], c["longitude"]), c["address"])
        for c in courts:
            if c["latitude"] is None or c["longitude"] is None:
                continue
            if c["id"] in placed or _same_place(c["name"], c["latitude"], c["longitude"], c["address"], shown):
                continue
            placed.add(c["id"])
            out.append(
                ThreadLocation(
                    id=c["id"],
                    title=c["name"],
                    startsAt=clock.iso(now),
                    endsAt=clock.iso(now),
                    timezone="UTC",
                    lat=c["latitude"],
                    lng=c["longitude"],
                    address=c["address"] or coords.get((c["latitude"], c["longitude"])),
                    session="Home court",
                )
            )
    return out


async def collect_places(db: Db, actor: Actor, convo: Convo, now: datetime) -> list[ThreadLocation]:
    is_coach = bool(actor["providerId"]) and actor["providerId"] == convo["providerId"]
    out: dict[str, ThreadLocation] = {}
    seen: set[str] = set()
    keys: dict[str, str] = {}
    await _direct_places(db, actor, convo, now, out, seen, keys)
    await _session_places(db, actor, convo, now, is_coach, out, seen, keys)
    await _event_places(db, actor, convo, now, is_coach, out, seen, keys)

    def compare(a: ThreadLocation, b: ThreadLocation) -> int:
        aa = 0 if _parse_iso(a["startsAt"]) <= now else 1
        bb = 0 if _parse_iso(b["startsAt"]) <= now else 1
        return (
            (aa - bb)
            or (1 if _parse_iso(a["startsAt"]) > _parse_iso(b["startsAt"]) else -1 if _parse_iso(a["startsAt"]) < _parse_iso(b["startsAt"]) else 0)
            or (-1 if a["id"] < b["id"] else 1)
        )

    dated = sorted(out.values(), key=cmp_to_key(compare))[:3]
    placed = {keys[loc["id"]][6:] for loc in dated if keys.get(loc["id"], "").startswith("court:")}
    return dated + await _home_courts(db, actor["userId"], convo, placed, now, dated, out)


async def thread_courts(db: Db, actor: Actor, conversation_id: str) -> list[ThreadCourt]:
    convo = await require_member(db, actor, conversation_id)
    coach_user = convo["providerUserId"]
    if convo["providerId"] and coach_user and actor["userId"] != coach_user and await either_blocked(db, actor["userId"], coach_user):
        raise fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})
    if not convo["providerId"]:
        return []
    lines = await readable_lines(db, actor["userId"], coach_user) if coach_user else {}
    if not lines.get("homeCourts", True):
        return []
    courts = await coach_courts.list_courts(db, convo["providerId"], active_only=True, order="manual")
    return [{"id": c["id"], "name": c["name"], "address": c["address"], "latitude": c["latitude"], "longitude": c["longitude"]} for c in courts]
