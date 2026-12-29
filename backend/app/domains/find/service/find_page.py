from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core.db import Db, maybe_one
from app.domains.accounts.repo import visibility as visibility_repo
from app.domains.accounts.service.visibility import class_place, readable_lines
from app.domains.coaches.repo import mypage as mypage_repo
from app.domains.coaches.service.profile import require_public_provider
from app.domains.connections.service.follows import pair_state
from app.domains.events.service.lists import event_cards
from app.domains.find.repo import find as repo
from app.domains.find.repo import players as players_repo
from app.domains.find.service.cards import as_camp_card, event_card, price_text, role_label
from app.domains.find.service.family_spots import FamilySpots, add_event_spots, family_spots
from app.domains.find.types import AskLink
from app.domains.packages.service.packages import list_packages
from app.domains.students.service.blocks import pair_block_state
from app.shared.format_lessons import level_limit_label
from app.shared.format_money import format_money
from app.shared.time_display import format_date_time, format_time, zoned_parts
from app.shared.wording import FIND_CARD_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EventCard
    from app.domains.find.types import CoachOpenDay, CoachPage, DaySlot, PageCourt, PageGroup, PagePrice


async def _listed_only(db: Db, cards: list[EventCard]) -> list[EventCard]:
    if not cards:
        return cards
    listed = {r["id"] for r in await db.query(repo.LISTED_IDS_SQL, [[c["id"] for c in cards]])}
    return [c for c in cards if c["id"] in listed]


def _open_days(sessions: list[dict[str, Any]]) -> list[CoachOpenDay]:
    days: dict[str, CoachOpenDay] = {}
    for s in sessions:
        spots_left = max(0, s["capacity"] - s["seatsTaken"])
        if not spots_left:
            continue
        day_key = str(zoned_parts(s["startsAt"], s["timezone"])["date"])
        day: CoachOpenDay | None = days.get(day_key)
        if day is None:
            day = {
                "date": day_key,
                "label": format_date_time(s["startsAt"], s["timezone"], {"hour": None, "minute": None}),
                "slots": [],
            }
            days[day_key] = day
        slot: DaySlot = {
            "sessionId": s["id"],
            "timeText": format_time(s["startsAt"], s["timezone"]),
            "title": FIND_CARD_COPY["paidHitting"] if s["kind"] == "hitting" else s["title"],
            "priceText": price_text(s["priceCents"]),
            "spotsLeft": spots_left,
            "bookLabel": FIND_CARD_COPY["book"],
        }
        day["slots"].append(slot)
    return list(days.values())


def _clock(minutes: int) -> str:
    hour = (minutes // 60) % 12 or 12
    return f"{hour}:{minutes % 60:02d}" if minutes % 60 else str(hour)


WEEKDAY_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]


def _class_subtitle(weekdays: list[int], start_time: str, duration_minutes: int) -> str:
    parts = [int(p) for p in start_time.split(":")[:2]]
    start = parts[0] * 60 + parts[1]
    end = start + duration_minutes
    first, last = _clock(start), _clock(end)
    start_meridiem = "PM" if 12 * 60 <= start < 24 * 60 else "AM"
    end_meridiem = "PM" if 12 * 60 <= end < 24 * 60 else "AM"
    span = f"{first}–{last} {end_meridiem}" if start_meridiem == end_meridiem else f"{first} {start_meridiem}–{last} {end_meridiem}"
    return f"{'/'.join(WEEKDAY_PLURAL[d] for d in weekdays)} {span}"


async def _own_spots(db: Db, actor: Actor | None, session_ids: list[str], event_ids: list[str]) -> FamilySpots:
    if not actor:
        return await family_spots(db, [], [], None)
    family = [pl["id"] for pl in await db.query(repo.FAMILY_SQL, [actor["userId"]])]
    me = await maybe_one(db, players_repo.SELF_PLAYER_SQL, [actor["userId"]])
    spots = await family_spots(db, family, session_ids, me["playerId"] if me else None)
    await add_event_spots(db, spots, family, event_ids)
    return spots


def _page_group(g: dict[str, Any], session_ids: list[str], spots: FamilySpots, lines: Mapping[str, bool]) -> PageGroup:
    return {
        "offeringId": g["offeringId"],
        "title": g["title"],
        "subtitle": _class_subtitle(g["weekdays"], g["startTime"], g["durationMinutes"]),
        "levelText": level_limit_label(g["levelSystem"], g["levelMin"], g["levelMax"], g["levelTiers"]),
        "priceText": price_text(g["priceCents"]),
        "durationMinutes": g["durationMinutes"],
        "nextSessionId": g["nextSessionId"],
        "placeText": class_place(lines, g["locationName"]),
        "booked": any(i in spots.booked for i in session_ids),
        "enrolled": list({p["playerId"]: p for i in session_ids for p in spots.enrolled.get(i, [])}.values()),
        "offeredPlayers": [p for i in session_ids for p in spots.offered.get(i, [])],
        "invited": any(spots.invited.get(i) for i in session_ids),
        "invitedPlayers": list({p["bookingId"]: p for i in session_ids for p in spots.invited.get(i, [])}.values()),
        "waitlistPosition": spots.waitlist.get(g["nextSessionId"] or ""),
    }


async def find_page(db: Db, actor: Actor | None, slug: str, at: datetime | None = None) -> CoachPage:
    reader = actor["userId"] if actor else ""
    provider = await require_public_provider(db, slug, reader)
    is_self = bool(actor and actor["providerId"] == provider["id"])
    owner = await maybe_one(db, visibility_repo.PROVIDER_USER_OF, [provider["id"]])
    assert owner is not None
    lines = await readable_lines(db, reader, owner["user_id"])
    pair = await pair_state(db, reader, owner["user_id"]) if actor else None
    blocked = await pair_block_state(db, reader, owner["user_id"]) if actor else "none"
    rates = (await maybe_one(db, repo.RATES_SQL, [provider["id"]])) or {}
    prices: list[PagePrice] = [
        {"label": label, "priceText": format_money(cents), "durationMinutes": minutes}
        for label, cents, minutes in (
            ("Private", provider["ratePrivateCents"], provider["privateMinutes"]),
            ("Junior private", provider["rateJuniorPrivateCents"], provider["privateMinutes"]),
            (FIND_CARD_COPY["groupSmall"], rates.get("semi"), None),
            ("Group", rates.get("group"), None),
            (FIND_CARD_COPY["paidHitting"], provider["rateHittingCents"], provider["hittingMinutes"]),
        )
        if cents
    ]
    if not lines["prices"]:
        prices = []
    courts: list[PageCourt] = (
        [{"id": c["id"], "name": c["name"], "address": c["address"]} for c in await db.query(repo.COURTS_SQL, [provider["id"]])] if lines["homeCourts"] else []
    )
    hidden = set() if is_self else set(await mypage_repo.hidden_offerings(db, provider["id"]))
    window_params: list[Any] = [provider["id"]] if at is None else [provider["id"], at]
    sessions = await db.query(repo.page_sessions_sql(at), window_params)
    shown = [s for s in sessions if is_self or (lines["openClasses"] and s["offeringId"] not in hidden)]
    days = _open_days(shown)
    groups = await db.query(repo.groups_sql(at), window_params)
    listed = await _listed_only(db, await event_cards(db, provider["id"])) if is_self or lines["openClasses"] else []
    spots = await _own_spots(db, actor, list(dict.fromkeys(s["id"] for s in sessions)), [e["id"] for e in listed])
    page_groups = [
        _page_group(g, [s["id"] for s in sessions if s["offeringId"] == g["offeringId"]], spots, lines)
        for g in groups
        if is_self or (lines["openClasses"] and g["offeringId"] not in hidden)
    ]
    ask: AskLink | None = None
    if not is_self and blocked == "none":
        ask = AskLink(providerId=provider["id"])
    camps = []
    for e in listed:
        card = as_camp_card(event_card(e, False))
        card["enrolled"] = spots.enrolled.get(e["id"], [])
        card["booked"] = bool(card["enrolled"])
        card["offeredPlayers"] = spots.offered.get(e["id"], [])
        card["invitedPlayers"] = spots.invited.get(e["id"], [])
        card["invited"] = bool(card["invitedPlayers"])
        camps.append(card)
    return {
        "provider": provider,
        "userId": owner["user_id"],
        "follow": {"following": pair["following"], "followedBy": pair["followedBy"], "connected": pair["connected"]} if pair else None,
        "roleLabel": role_label(provider),
        "courts": courts,
        "prices": prices,
        "openTimes": days,
        "groups": page_groups,
        "camps": camps,
        "classesShown": is_self or lines["openClasses"],
        "packs": await list_packages(db, provider["id"], active_only=True) if (is_self or lines["prices"]) else [],
        "ask": ask,
    }
