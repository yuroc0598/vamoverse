from collections.abc import Awaitable, Callable
from datetime import date as _date
from datetime import datetime
from typing import Any, Literal

from pydantic import TypeAdapter

from app.core.clock import business_now
from app.core.clock import from_ms as _from_ms
from app.core.clock import iso as _iso
from app.core.clock import ms as _ms
from app.core.db import Db, tx
from app.core.errors import AppError, fail
from app.core.fields import Day as IsoDate
from app.domains.availability.repo import write as repo
from app.domains.availability.schemas import CourtDefault, CourtExplicit
from app.domains.availability.service.derive import read_availability_snapshot, resolve_role
from app.domains.availability.service.wall import wall_to_instant
from app.domains.availability.types import AvailabilityWrite, CourtChoice, CourtIntent, PlanRefusal, RuleRow, Window, WriteOutcome, WriteScope
from app.domains.coaches.service.courts import list_courts
from app.shared.time import format_date_time
from app.shared.wording import HOURS_COPY

MINUTE = 60_000
SCAN_WEEKS = 52
MAX_DAYS = 42

MESSAGES: dict[str, str] = {
    "not_minute_aligned": "Use whole minutes.",
    "scope_unsupported": "That change isn’t available for this time.",
    "end_before_start": HOURS_COPY["endAfterStart"],
    "visible_outside_source": "That time isn’t part of this block.",
    "fold_unrepresentable": "That time can’t be saved on this day.",
    "boundary_outside_day": "Pick a time within the day.",
    "stale_revision": "Your calendar changed. Try again.",
    "stale_fragment": "This time changed. Try again.",
    "target_not_active_on_date": "This time is no longer there.",
    "target_past": "That time has already passed.",
    "day_unknown": "This day can’t be changed right now.",
    "start_passed": "Pick a time that hasn’t passed.",
    "court_unavailable": "Pick a court.",
    "courts_none_listed": "Pick a court from Calendar settings.",
    "length_missing": "Set your lesson length first.",
    "role_required": "Choose lessons or hitting first.",
}


class RefusedError(Exception):
    def __init__(self, refusal: dict[str, Any]):
        super().__init__(refusal.get("reason"))
        self.refusal = refusal


def refuse(code: str, reason: str, field: str, message: str, extra: dict[str, Any] | None = None) -> RefusedError:
    return RefusedError({"code": code, "reason": reason, "field": field, "message": message, **(extra or {})})


async def refusal_error(provider_id: str, role: Literal["private", "hitting"] | None, r: dict[str, str], refusal: dict[str, Any]) -> AppError:
    read = await read_availability_snapshot(provider_id, r["from"], r["to"], role, business_now())
    details = {
        "reason": refusal["reason"],
        "field": refusal["field"],
        **{k: v for k, v in refusal.items() if k not in ("code", "reason", "field", "message")},
        "revision": read["revision"],
        "asOf": read["asOf"],
        "days": read["days"],
    }
    if refusal["code"] == "conflict":
        return fail.conflict(refusal["message"], details)
    return fail.bad_request(refusal["message"], details)


def planner_refusal(r: PlanRefusal) -> RefusedError:
    field = "recurrence" if r["reason"] == "scope_unsupported" else _field_of(r.get("field"))
    extra: dict[str, Any] = {}
    if r.get("field") is not None:
        extra["endpoint"] = r["field"]
    if r.get("role") is not None:
        extra["role"] = r["role"]
    if r.get("instant") is not None:
        extra["instant"] = r["instant"]
    if r.get("wall") is not None:
        extra["wall"] = r["wall"]
    return refuse("bad_request", r["reason"], field, MESSAGES.get(r["reason"], r["reason"]), extra)


def _field_of(endpoint: str | None) -> str:
    if endpoint is None:
        return "none"
    return "start" if endpoint.endswith("startsAt") else "end"


def parse_ref(ref: str) -> dict[str, str] | None:
    at = ref.rfind("@")
    if at < 1:
        return None
    day = ref[at + 1 :]
    try:
        TypeAdapter(IsoDate).validate_python(day)
    except Exception:
        return None
    return {"ruleRef": ref[:at], "date": day}


def to_date(value: str) -> datetime:
    return datetime.fromisoformat(value)


def gate(entries: list[tuple[str, str | None]]) -> None:
    for field, value in entries:
        if value is None:
            continue
        try:
            ms = _ms(datetime.fromisoformat(value))
        except ValueError:
            ms = float("nan")
        if not isinstance(ms, int) or ms % MINUTE != 0:
            raise fail.bad_request(
                MESSAGES["not_minute_aligned"],
                {
                    "reason": "not_minute_aligned",
                    "field": "start" if field.endswith("startsAt") else "end",
                    "endpoint": field,
                    "instant": "invalid" if not isinstance(ms, int) else _iso(_from_ms(ms)),
                },
            )


def intent_of(row: RuleRow) -> CourtIntent:
    return {"explicit": row["courtId"] is not None or row["courtExplicit"], "courtId": row["courtId"]}


def overlap(a: Window, b: Window) -> bool:
    return a["start"] < b["end"] and b["start"] < a["end"]


async def lock(ctx: WriteScope, revision: int) -> dict[str, str]:
    row = await repo.lock_provider_row(ctx["t"], ctx["providerId"])
    if row is None:
        raise RuntimeError("provider is missing")
    ctx["now"] = business_now()
    if int(row["revision"]) != revision:
        raise refuse("conflict", "stale_revision", "none", MESSAGES["stale_revision"])
    return {"userId": row["userId"], "zone": row["zone"]}


async def prerequisite(ctx: WriteScope) -> None:
    p = await repo.provider_offer(ctx["t"], ctx["providerId"])
    if p is None:
        raise RuntimeError("provider is missing")
    resolved = resolve_role(p, ctx["role"])
    if resolved["unknown"] is not None:
        raise refuse(
            "bad_request", resolved["unknown"], "none", MESSAGES[resolved["unknown"]], {"prerequisite": {"step": "offer", "reason": resolved["unknown"]}}
        )


def range_of(day: str, r: dict[str, str] | None) -> dict[str, str]:
    if r is None:
        return {"from": day, "to": day}
    span_days = (_date.fromisoformat(r["to"]) - _date.fromisoformat(r["from"])).days + 1
    if span_days < 1 or span_days > MAX_DAYS or day < r["from"] or day > r["to"]:
        raise fail.bad_request(f"Choose 1 to {MAX_DAYS} days that include the day you are changing.", {"reason": "range_invalid", "field": "none"})
    return r


async def run(
    provider_id: str,
    day: str,
    revision: int,
    role: Literal["private", "hitting"] | None,
    day_range: dict[str, str] | None,
    body: Callable[[WriteScope, str, str], Awaitable[WriteOutcome]],
    needs_length: bool = True,
) -> AvailabilityWrite:
    r = range_of(day, day_range)
    try:

        async def framed(t: Db) -> WriteOutcome:
            ctx: WriteScope = {"t": t, "providerId": provider_id, "role": role}
            locked = await lock(ctx, revision)
            if needs_length:
                await prerequisite(ctx)
            return await body(ctx, locked["zone"], locked["userId"])

        async with tx() as t:
            outcome = await framed(t)
    except RefusedError as e:
        raise await refusal_error(provider_id, role, r, e.refusal) from None
    read = await read_availability_snapshot(provider_id, r["from"], r["to"], role, business_now())
    return {"unchanged": outcome["unchanged"], "revision": read["revision"], "asOf": read["asOf"], "days": read["days"]}


async def court_error(ctx: WriteScope, choice: CourtDefault | CourtExplicit | CourtChoice) -> RefusedError | None:
    mode, court_id = choice_dict(choice)["mode"], choice_dict(choice)["courtId"]
    courts = await list_courts(ctx["t"], ctx["providerId"])
    if mode == "explicit":
        if any(c["id"] == court_id for c in courts):
            return None
        return refuse("bad_request", "court_unavailable", "court", MESSAGES["court_unavailable"], {"courtId": court_id})
    if courts:
        return None
    return refuse("bad_request", "courts_none_listed", "court", MESSAGES["courts_none_listed"])


def choice_dict(choice: CourtDefault | CourtExplicit | CourtChoice) -> CourtChoice:
    if isinstance(choice, dict):
        return {"mode": choice.get("mode"), "courtId": choice.get("courtId")}
    return {"mode": choice.mode, "courtId": choice.court_id if isinstance(choice, CourtExplicit) else None}


def short_date(day: str, zone: str) -> str:
    return format_date_time(wall_to_instant(day, "12:00", zone), zone, {"hour": None, "minute": None})
