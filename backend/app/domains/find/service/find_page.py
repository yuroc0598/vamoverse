from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core.db import Db, maybe_one
from app.domains.chat.service.subtitles import weekly_text
from app.domains.coaches.service.profile import require_public_provider
from app.domains.events.service.lists import event_cards
from app.domains.find.repo import find as repo
from app.domains.find.service.cards import as_camp_card, event_card, price_text, role_label
from app.domains.find.types import AskLink
from app.domains.packages.service.packages import list_packages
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


async def find_page(db: Db, actor: Actor | None, slug: str, at: datetime | None = None) -> CoachPage:
    provider = await require_public_provider(db, slug)
    is_self = bool(actor and actor["providerId"] == provider["id"])
    rates = (await maybe_one(db, repo.RATES_SQL, [provider["id"]])) or {}
    prices: list[PagePrice] = [
        {"label": label, "priceText": format_money(cents)}
        for label, cents in (
            ("Private", provider["ratePrivateCents"]),
            (FIND_CARD_COPY["groupSmall"], rates.get("semi")),
            ("Group", rates.get("group")),
            (FIND_CARD_COPY["paidHitting"], provider["rateHittingCents"]),
        )
        if cents
    ]
    courts: list[PageCourt] = [{"id": c["id"], "name": c["name"], "address": c["address"]} for c in await db.query(repo.COURTS_SQL, [provider["id"]])]
    window_params: list[Any] = [provider["id"]] if at is None else [provider["id"], at]
    sessions = await db.query(repo.page_sessions_sql(at), window_params)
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
    groups = await db.query(repo.groups_sql(at), window_params)
    page_groups: list[PageGroup] = [
        {
            "offeringId": g["offeringId"],
            "title": g["title"],
            "subtitle": weekly_text(g["weekdays"], g["startTime"]),
            "levelText": level_limit_label(g["levelSystem"], g["levelMin"], g["levelMax"], g["levelTiers"]),
            "priceText": price_text(g["priceCents"]),
            "nextSessionId": g["nextSessionId"],
        }
        for g in groups
    ]
    ask: AskLink | None = None
    if not is_self:
        ask = AskLink(providerId=provider["id"])
    camps = []
    for e in await _listed_only(db, await event_cards(db, provider["id"])):
        camps.append(as_camp_card(event_card(e, False)))
    return {
        "provider": provider,
        "roleLabel": role_label(provider),
        "courts": courts,
        "prices": prices,
        "openTimes": list(days.values()),
        "groups": page_groups,
        "camps": camps,
        "packs": await list_packages(db, provider["id"], active_only=True),
        "ask": ask,
    }
