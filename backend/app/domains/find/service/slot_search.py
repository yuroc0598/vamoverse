from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal, TypedDict

from app.core import clock
from app.core.db import Db
from app.domains.accounts.service.visibility import class_place, readable_lines_many
from app.domains.availability.service.derive import DayBuild, active_on, build_day, resolve_role
from app.domains.availability.service.open import SlotSearch, day_open_slots, terms_for
from app.domains.availability.service.wall import day_bounds, wall_to_instant
from app.domains.find.repo import slot_search as repo
from app.domains.find.service.cards import slot_card
from app.shared.time import add_days, today_in, zoned_parts, zoned_to_utc
from app.shared.time_base import parse, zone_info
from app.shared.time_display import format_session_range

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, Player
    from app.domains.availability.types import Interval, TimeOffSpan
    from app.domains.find.schemas import FindQuery
    from app.domains.find.types import RawCard, SlotRow

Role = Literal["private", "hitting"]
MINUTE = 60_000


class SlotFilters(TypedDict):
    dateFrom: str | None
    dateTo: str | None
    days: list[int] | None
    times: list[str] | None
    maxPriceCents: int | None
    minPriceCents: int | None
    minuteFrom: int | None
    minuteTo: int | None


def _slot_day(starts_at: str, zone: str) -> tuple[int, str]:
    local = parse(starts_at).astimezone(zone_info(zone))
    return (local.weekday() + 1) % 7, "morning" if local.hour < 12 else "afternoon" if local.hour < 17 else "evening"


def _fits(starts_at: str, zone: str, days: list[int] | None, times: list[str] | None, minute_from: int | None, minute_to: int | None) -> bool:
    dow, part = _slot_day(starts_at, zone)
    if days and dow not in days:
        return False
    if times and part not in times:
        return False
    if minute_from is not None and minute_to is not None:
        local = parse(starts_at).astimezone(zone_info(zone))
        if not (minute_from <= local.hour * 60 + local.minute <= minute_to):
            return False
    return True


def _occurrences(rows: list[dict[str, Any]], zone: str, search_from: datetime, search_to: datetime) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    last_date = str(zoned_parts(search_to, zone)["date"])
    for r in rows:
        if not r["weekly"]:
            out.append({"id": r["id"], "startsAt": r["startsAt"], "endsAt": r["endsAt"], "note": r["note"], "weekly": False})
            continue
        first = zoned_parts(r["startsAt"], zone)
        minutes = (r["endsAt"] - r["startsAt"]).total_seconds() / 60
        current = str(first["date"])
        while current <= last_date and (not r["until"] or current <= r["until"]):
            starts_at = zoned_to_utc(current, str(first["time"]), zone)
            ends_at = starts_at + timedelta(minutes=minutes)
            if ends_at > search_from and starts_at < search_to:
                out.append({"id": r["id"], "startsAt": starts_at, "endsAt": ends_at, "note": r["note"], "weekly": True})
            current = add_days(current, 7)
    return sorted(out, key=lambda b: (b["startsAt"],))


def _time_off(
    off_rows: list[dict[str, Any]], weekly_rows: dict[str, dict[str, Any]], zone: str, search_from: datetime, search_to: datetime, gap: int
) -> tuple[list[TimeOffSpan], list[Interval]]:
    wall: dict[str, dict[str, Any]] = {}
    for rid, r in weekly_rows.items():
        a = zoned_parts(r["startsAt"], zone)
        z = zoned_parts(r["endsAt"], zone)
        wall[rid] = {
            "start": str(a["time"]),
            "end": str(z["time"]),
            "days": (parse(f"{z['date']}T00:00:00Z") - parse(f"{a['date']}T00:00:00Z")).days,
        }
    unfaithful: list[Interval] = []
    time_off: list[TimeOffSpan] = []
    for b in _occurrences(off_rows, zone, search_from, search_to):
        start = clock.ms(b["startsAt"])
        end = clock.ms(b["endsAt"])
        w = wall.get(b["id"])
        if w is None:
            time_off.append({"id": b["id"], "weekly": b["weekly"], "start": start, "end": end, "faithful": True})
            continue
        day = str(zoned_parts(clock.from_ms(start), zone)["date"])
        exact_start = clock.ms(wall_to_instant(day, w["start"], zone))
        exact_end = clock.ms(wall_to_instant(add_days(day, w["days"]), w["end"], zone))
        faithful = exact_start == start and exact_end == end
        if not faithful:
            unfaithful.append({"start": min(start, exact_start) - gap, "end": max(end, exact_end) + gap})
        time_off.append({"id": b["id"], "weekly": True, "start": start, "end": end, "faithful": faithful})
    return time_off, unfaithful


class SlotInputs(TypedDict):
    grouped: dict[str, dict[str, list]]
    skips: dict[str, set[str]]
    weekly: dict[str, dict[str, dict[str, Any]]]


async def _load_inputs(db: Db, wanted: list[str], start: str, end: str, window_from: datetime, window_to: datetime) -> SlotInputs:
    grouped: dict[str, dict[str, list]] = {}
    for key, rows in (
        ("rules", await db.query(repo.RULES_SQL, [wanted])),
        ("once", await db.query(repo.ONCE_SQL, [wanted, start, end])),
        ("off", await db.query(repo.OFF_SQL, [wanted, window_from, window_to])),
        ("courts", await db.query(repo.COURTS_SQL, [wanted])),
        ("busy", await db.query(repo.BUSY_SQL, [wanted, window_from, window_to, True])),
    ):
        slot: dict[str, list] = {}
        for r in rows:
            slot.setdefault(r["providerId"], []).append(r)
        grouped[key] = slot
    for r in await db.query(repo.PERSONAL_SQL, [wanted, window_from, window_to]):
        grouped["busy"].setdefault(r["providerId"], []).append(r)
    for r in await db.query(repo.PERSONAL_EVENT_SQL, [wanted, window_from, window_to]):
        grouped["busy"].setdefault(r["providerId"], []).append(r)
    skips: dict[str, set[str]] = {}
    for r in await db.query(repo.SKIPS_SQL, [wanted, start, end]):
        skips.setdefault(r["providerId"], set()).add(f"{r['weekday']}:{r['startTime']}:{r['onDate']}")
    weekly: dict[str, dict[str, dict[str, Any]]] = {}
    for r in await db.query(repo.WEEKLY_OFF_SQL, [wanted]):
        weekly.setdefault(r["providerId"], {})[r["id"]] = r
    return {"grouped": grouped, "skips": skips, "weekly": weekly}


class ScanCtx(TypedDict):
    filters: SlotFilters
    start: str
    spanDays: int
    earliest: int
    nowMs: int
    at: datetime


def _scan_coach(pid: str, p: Any, inputs: SlotInputs, ctx: ScanCtx, window_from: datetime, window_to: datetime, seen: dict[str, bool]) -> list[SlotRow]:
    zone = p["timezone"]
    today = today_in(zone, ctx["at"])
    gap = p["gapMinutes"] * MINUTE
    grouped, skips, weekly = inputs["grouped"], inputs["skips"], inputs["weekly"]
    time_off, unfaithful = _time_off(grouped["off"].get(pid, []), weekly.get(pid, {}), zone, window_from, window_to, gap)
    booked: list[Interval] = sorted(
        ({"start": clock.ms(b["startsAt"]), "end": clock.ms(b["endsAt"])} for b in grouped["busy"].get(pid, [])),
        key=lambda span: (span["start"], span["end"]),
    )
    filters = ctx["filters"]
    out: list[SlotRow] = []
    for role in ("private", "hitting"):
        t = terms_for(p, role, junior=False)
        minutes, price = t["minutes"], t["priceCents"]
        if not t["offered"] or minutes is None or price is None:
            continue
        too_expensive = filters["maxPriceCents"] is not None and price > filters["maxPriceCents"]
        too_cheap = filters["minPriceCents"] is not None and price < filters["minPriceCents"]
        if too_expensive or too_cheap:
            continue
        unknown = resolve_role(p, role)["unknown"]
        for i in range(ctx["spanDays"]):
            day = add_days(ctx["start"], i)
            built = build_day(
                DayBuild(
                    day=day,
                    zone=zone,
                    today=today,
                    rows_today=active_on(grouped["rules"].get(pid, []), grouped["once"].get(pid, []), skips.get(pid, set()), day),
                    unknown=unknown,
                    minutes=minutes,
                    courts=grouped["courts"].get(pid, []),
                    booked=booked,
                    time_off=time_off,
                    unfaithful=unfaithful,
                    gap=gap,
                    earliest=ctx["earliest"],
                )
            )
            if built["state"] != "known":
                continue
            search = SlotSearch(
                day=built, zone=zone, length=minutes * MINUTE, price=price, minutes=minutes, provider_id=pid, role=role, own=False, now_ms=ctx["nowMs"]
            )
            slots = day_open_slots(search)
            fitting = [s for s in slots if _fits(s["startsAt"], zone, filters["days"], filters["times"], filters["minuteFrom"], filters["minuteTo"])]
            if fitting:
                out.append(
                    {
                        "providerId": pid,
                        "providerSlug": p["slug"],
                        "providerName": p["providerName"],
                        "role": role,
                        "slot": fitting[0],
                        "placeText": class_place(seen, fitting[0]["courtName"]),
                        "priceCents": price,
                        "minutes": minutes,
                        "timezone": zone,
                    }
                )
                break
    return out


async def first_slots(
    db: Db,
    actor: Actor | None,
    provider_ids: list[str],
    filters: SlotFilters,
    player: Player | None,
    at: datetime,
) -> list[SlotRow]:
    providers = {p["id"]: p for p in await db.query(repo.PROVIDERS_SQL, [provider_ids])} if provider_ids else {}
    viewer = actor["userId"] if actor else None
    own = actor["providerId"] if actor else None
    blocked = {r["userId"] for r in await db.query(repo.BLOCKED_SQL, [viewer, [p["userId"] for p in providers.values()]])} if viewer and providers else set()
    junior = bool(player and player.get("guardianUserId"))
    wanted = [pid for pid, p in providers.items() if pid != own and p["userId"] not in blocked and not (junior and p["safety"] != "verified")]
    if not wanted:
        return []
    start, span_days = _resolve_window(filters["dateFrom"], filters["dateTo"], [providers[pid]["timezone"] for pid in wanted], at)
    end = add_days(start, span_days - 1)
    top_gap = max(providers[pid]["gapMinutes"] for pid in wanted)
    search_from = min(clock.ms(day_bounds(start, providers[pid]["timezone"])["startsAt"]) for pid in wanted) - top_gap * MINUTE
    search_to = max(clock.ms(day_bounds(add_days(end, 1), providers[pid]["timezone"])["startsAt"]) for pid in wanted) + top_gap * MINUTE
    window_from, window_to = clock.from_ms(search_from), clock.from_ms(search_to)
    loaded = await _load_inputs(db, wanted, start, end, window_from, window_to)
    lines = await readable_lines_many(db, viewer or "", [providers[pid]["userId"] for pid in wanted])
    earliest = (clock.ms(at) // MINUTE + 1) * MINUTE
    ctx: ScanCtx = {"filters": filters, "start": start, "spanDays": span_days, "earliest": earliest, "nowMs": clock.ms(at), "at": at}
    out: list[SlotRow] = []
    for pid in wanted:
        out += _scan_coach(pid, providers[pid], loaded, ctx, window_from, window_to, lines.get(providers[pid]["userId"], {}))
    return out


def _slot_raw(row: SlotRow) -> RawCard:
    s = row["slot"]
    return {
        "card": slot_card(row),
        "at": clock.ms(parse(s["startsAt"])),
        "kind": row["role"],
        "lessonKind": row["role"],
        "capacity": 1,
        "spotsLeft": 1,
        "availability": "open",
        "dayCount": None,
        "amountCents": row["priceCents"],
        "amountIsFrom": False,
        "target": {"kind": "openTime", "id": s["slotToken"]},
        "endsAt": parse(s["endsAt"]),
        "timezone": row["timezone"],
        "rangeText": format_session_range(s["startsAt"], s["endsAt"], row["timezone"]),
        "providerId": row["providerId"],
        "offeringId": None,
        "hostSlug": row["providerSlug"],
    }


def _resolve_window(date_from: str | None, date_to: str | None, zones: list[str], at: datetime) -> tuple[str, int]:
    defaults = [today_in(zone, at) for zone in zones] or [at.date().isoformat()]
    starts = [max(date_from, default) for default in defaults] if date_from else defaults
    start = min(starts)
    if date_to and date_to >= start:
        span = (parse(f"{date_to}T00:00:00Z") - parse(f"{start}T00:00:00Z")).days + 1
        return start, max(1, min(span, 42))
    return start, 14


async def merge_slot_rows(
    db: Db,
    actor: Actor | None,
    data: FindQuery,
    player: Player | None,
    what: set[str],
    at: datetime,
    people: list[dict[str, Any]],
    raws: list[RawCard],
) -> list[RawCard]:
    roles = [r for r in ("private", "hitting") if r in what]
    if not roles or not people:
        return raws
    slot_filters: SlotFilters = {
        "dateFrom": data.date_from,
        "dateTo": data.date_to,
        "days": list(data.days) if data.days else None,
        "times": list(data.times) if data.times else None,
        "maxPriceCents": data.max_price_cents,
        "minPriceCents": data.min_price_cents,
        "minuteFrom": data.time_from_minutes,
        "minuteTo": data.time_to_minutes,
    }
    found = await first_slots(
        db,
        actor,
        list(dict.fromkeys(p["providerId"] for p in people)),
        slot_filters,
        player,
        at,
    )
    by_candle = {(s["providerId"], s["role"]): s for s in found if s["role"] in roles}
    if not by_candle:
        return raws
    earliest: dict[tuple[str, str], int] = {}
    for r in raws:
        if r["kind"] in ("private", "hitting") and r["providerId"] and r["at"] is not None:
            key = (r["providerId"], r["kind"])
            if key not in earliest or r["at"] < earliest[key]:
                earliest[key] = r["at"]
    out = []
    for r in raws:
        key = (r["providerId"] or "", r["kind"])
        cand = by_candle.get(key)
        if cand is not None and r["kind"] in ("private", "hitting") and r["at"] is not None and clock.ms(parse(cand["slot"]["startsAt"])) < r["at"]:
            continue
        out.append(r)
    for key, cand in by_candle.items():
        if key in earliest and earliest[key] <= clock.ms(parse(cand["slot"]["startsAt"])):
            continue
        out.append(_slot_raw(cand))
    return out
