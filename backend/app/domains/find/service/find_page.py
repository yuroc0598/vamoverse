from __future__ import annotations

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
from app.domains.find.service.cards import as_camp_card, event_card, invited_entry, price_text, role_label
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
    from app.domains.find.types import CoachOpenDay, CoachPage, DaySlot, EnrolledPlayer, InvitedPlayer, PageCourt, PageGroup, PagePrice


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


async def _group_booking_state(
    db: Db, actor: Actor | None, sessions: list[dict[str, Any]]
) -> tuple[set[str], dict[str, list[EnrolledPlayer]], dict[str, int], dict[str, list[InvitedPlayer]]]:
    booked: set[str] = set()
    enrolled: dict[str, list[EnrolledPlayer]] = {}
    waitlist: dict[str, int] = {}
    invited: dict[str, list[InvitedPlayer]] = {}
    if not actor:
        return booked, enrolled, waitlist, invited
    fam = await db.query(repo.FAMILY_SQL, [actor["userId"]])
    fam_ids = [pl["id"] for pl in fam]
    me = await maybe_one(db, players_repo.SELF_PLAYER_SQL, [actor["userId"]])
    s_ids = list(dict.fromkeys(s["id"] for s in sessions))
    if fam_ids and s_ids:
        for r in await db.query(repo.BOOKED_SESSIONS_SQL, [s_ids, fam_ids]):
            booked.add(r["id"])
        for r in await db.query(repo.ENROLLED_SESSIONS_SQL, [s_ids, fam_ids]):
            enrolled.setdefault(r["id"], []).append({"playerId": r["playerId"], "name": r["name"]})
        for r in await db.query(repo.INVITED_SESSIONS_SQL, [s_ids, fam_ids]):
            invited.setdefault(r["id"], []).append(invited_entry(r["playerId"], r["name"], r["bookingId"], r["offerExpiresAt"], r["startsAt"], r["timezone"]))
        if me:
            for r in await db.query(repo.WAITLIST_POSITIONS_SQL, [s_ids, me["playerId"]]):
                waitlist[r["id"]] = r["pos"]
    return booked, enrolled, waitlist, invited


async def _camps_of_family(db: Db, actor: Actor | None, camp_ids: list[str]) -> dict[str, list[EnrolledPlayer]]:
    signed_up: dict[str, list[EnrolledPlayer]] = {}
    if not actor or not camp_ids:
        return signed_up
    fam_ids = [pl["id"] for pl in await db.query(repo.FAMILY_SQL, [actor["userId"]])]
    for r in await db.query(repo.ENROLLED_EVENTS_SQL, [camp_ids, fam_ids]) if fam_ids else []:
        signed_up.setdefault(r["id"], []).append({"playerId": r["playerId"], "name": r["name"]})
    return signed_up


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
    booked, enrolled, waitlist, group_invited = await _group_booking_state(db, actor, sessions)
    page_groups: list[PageGroup] = [
        {
            "offeringId": g["offeringId"],
            "title": g["title"],
            "subtitle": _class_subtitle(g["weekdays"], g["startTime"], g["durationMinutes"]),
            "levelText": level_limit_label(g["levelSystem"], g["levelMin"], g["levelMax"], g["levelTiers"]),
            "priceText": price_text(g["priceCents"]),
            "durationMinutes": g["durationMinutes"],
            "nextSessionId": g["nextSessionId"],
            "placeText": class_place(lines, g["locationName"]),
            "booked": any(s["id"] in booked for s in sessions if s["offeringId"] == g["offeringId"]),
            "enrolled": list({p["playerId"]: p for s in sessions if s["offeringId"] == g["offeringId"] for p in enrolled.get(s["id"], [])}.values()),
            "invited": any(group_invited.get(s["id"]) for s in sessions if s["offeringId"] == g["offeringId"]),
            "invitedPlayers": list(
                {p["bookingId"]: p for s in sessions if s["offeringId"] == g["offeringId"] for p in group_invited.get(s["id"], [])}.values()
            ),
            "waitlistPosition": waitlist.get(g["nextSessionId"] or ""),
        }
        for g in groups
        if is_self or (lines["openClasses"] and g["offeringId"] not in hidden)
    ]
    ask: AskLink | None = None
    if not is_self and blocked == "none":
        ask = AskLink(providerId=provider["id"])
    camps = []
    listed = await _listed_only(db, await event_cards(db, provider["id"])) if is_self or lines["openClasses"] else []
    camp_enrolled = await _camps_of_family(db, actor, [e["id"] for e in listed])
    for e in listed:
        card = as_camp_card(event_card(e, False))
        present = camp_enrolled.get(e["id"], [])
        card["booked"] = bool(present)
        card["enrolled"] = present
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
