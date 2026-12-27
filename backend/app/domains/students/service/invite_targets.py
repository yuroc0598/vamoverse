from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.players import get_player
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.chat.service.subtitles import weekly_text
from app.domains.connections.service.connections import is_connected
from app.domains.events.service.events import get_event_row
from app.domains.events.service.lists import event_cards
from app.domains.events.service.views import eligibility_for, limits_for, list_options
from app.domains.schedule.service.sessions import get_session
from app.domains.students.repo import invite_targets as repo
from app.domains.students.service.blocks import either_blocked
from app.shared.events_format import event_date_range, event_days_label, short_time
from app.shared.format import format_money
from app.shared.time import format_occurrence, format_session_range
from app.shared.time_base import parse, zone_info
from app.shared.wording import FIND_CARD_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.students.types import EventTarget, GroupTarget, InviteProvider, InviteTargets, PrivateTarget, TargetPlayer

MAX_GROUPS = 20


async def invite_targets(db: Db, provider: InviteProvider, player_id: str) -> InviteTargets:
    link = await maybe_one(db, repo.INVITE_LINK_SQL, [provider["providerId"], player_id])
    player = await get_player(db, player_id) if link is not None else None
    if link is None or player is None:
        raise fail.not_found("Student")
    shown: TargetPlayer = {
        "id": player["id"],
        "displayName": link["displayName"],
        "isChild": link["junior"],
        "guardianName": link["guardianName"] if link["junior"] else None,
    }
    none: InviteTargets = {
        "player": shown,
        "private": {"available": False, "reason": "unavailable", "lengthMinutes": None, "priceText": None, "place": None, "whenText": None},
        "groups": [],
        "events": [],
    }
    if await either_blocked(db, provider["userId"], link["contactUserId"]):
        return none
    return {
        "player": shown,
        "private": await _private_target(db, provider, link["contactUserId"]),
        "groups": await _group_targets(db, provider["providerId"], player),
        "events": await _event_targets(db, provider["providerId"], player),
    }


def _no(reason: Literal["not_offered", "setup_incomplete", "unavailable"]) -> PrivateTarget:
    return {"available": False, "reason": reason, "lengthMinutes": None, "priceText": None, "place": None, "whenText": None}


async def _private_target(db: Db, provider: InviteProvider, contact_user_id: str) -> PrivateTarget:
    if not await is_connected(db, provider["userId"], contact_user_id):
        return _no("unavailable")
    row = await maybe_one(db, repo.PRIVATE_SETUP_SQL, [provider["providerId"]])
    if row is None or not row["coaching"]:
        return _no("not_offered")
    if row["rateCents"] is None or row["minutes"] is None or not row["hours"]:
        return _no("setup_incomplete")
    return {
        "available": True,
        "reason": None,
        "lengthMinutes": row["minutes"],
        "priceText": format_money(row["rateCents"]) if row["rateCents"] > 0 else FIND_CARD_COPY["free"],
        "place": None,
        "whenText": None,
    }


async def _group_targets(db: Db, provider_id: str, player: Player) -> list[GroupTarget]:
    rows = await db.query(repo.GROUP_OPTIONS_SQL, [provider_id, player["id"], clock.business_now()])
    out: list[GroupTarget] = []
    for r in rows:
        session = await get_session(db, r["sessionId"])
        if session is None or session["capacity"] - session["seatsTaken"] <= 0:
            continue
        same_gender = 0
        if session["discipline"] == "mixed_doubles" and player["gender"]:
            same_gender = (await db.query(repo.SAME_GENDER_SQL, [session["id"], player["gender"]]))[0]["n"]
        if not check_eligibility(session, player, same_gender).get("ok"):
            continue
        out.append(
            {
                "offeringId": r["offeringId"],
                "title": r["title"],
                "kind": r["kind"],
                "subtitle": weekly_text(r["weekdays"], r["startTime"])
                if r["weekdays"]
                else format_session_range(session["startsAt"], session["endsAt"], session["timezone"]),
                "place": session["locationName"],
                "priceText": format_money(session["priceCents"]) if session["priceCents"] > 0 else FIND_CARD_COPY["free"],
                "whenText": format_occurrence(session["startsAt"], session["endsAt"], session["timezone"]) or "",
                "nextSessionId": session["id"],
                "nextStartsAt": clock.iso(session["startsAt"]),
                "eligible": True,
            }
        )
        if len(out) >= MAX_GROUPS:
            break
    return out


def _clock(at: datetime | str, time_zone: str) -> str:
    shown = short_time(at, time_zone)
    return "noon" if shown == "12 PM" else shown


async def _event_days_text(db: Db, event_id: str, time_zone: str, start_date: str, end_date: str) -> str:
    days = await db.query(repo.EVENT_SCHEDULED_DAYS_SQL, [event_id])
    if not days:
        return event_date_range(start_date, end_date)
    dates = [day["date"] for day in days]
    label = event_days_label(dates)
    if len(dates) == 1:
        label = f"{date.fromisoformat(dates[0]).strftime('%a')}, {label}"
    zone = zone_info(time_zone)
    spans = set()
    for day in days:
        start = parse(day["startsAt"]).astimezone(zone)
        end = parse(day["endsAt"]).astimezone(zone)
        spans.add((start.hour, start.minute, end.hour, end.minute))
    if len(spans) == 1:
        label += f" · {_clock(days[0]['startsAt'], time_zone)}–{_clock(days[0]['endsAt'], time_zone)}"
    return label


async def _event_targets(db: Db, provider_id: str, player: Player) -> list[EventTarget]:
    out: list[EventTarget] = []
    for card in await event_cards(db, provider_id):
        if not card["open"] or not card["startDate"]:
            continue
        if await maybe_one(db, repo.OPEN_REG_SQL, [card["id"], player["id"]]):
            continue
        row = await get_event_row(db, card["id"])
        if row is None:
            continue
        age_on_date = card["startDate"][:4] + "-12-31" if row["kind"] == "match" else card["startDate"]
        what: Literal["camp", "division"] = "division" if row["kind"] == "match" else "camp"
        options = await list_options(db, row)
        fits = any(
            eligibility_for(
                limits_for(row, o),
                player,
                options={
                    "age_on_date": age_on_date,
                    "seats_left": max(1, o["seatsLeft"]),
                    "is_open": True,
                    "already_registered": False,
                    "what": what,
                },
            ).get("eligible")
            for o in options
        )
        if not fits:
            continue
        days = await _event_days_text(db, card["id"], row["timezone"], card["startDate"], card["endDate"] or card["startDate"])
        cheapest = min(options, key=lambda o: o["currentPriceCents"], default=None)
        out.append(
            {
                "eventId": card["id"],
                "title": card["title"],
                "dateText": days,
                "place": row["locationName"],
                "priceText": cheapest["priceText"] if cheapest is not None else None,
                "whenText": days,
                "optionId": cheapest["id"] if cheapest is not None else None,
                "eligible": True,
            }
        )
    return out
