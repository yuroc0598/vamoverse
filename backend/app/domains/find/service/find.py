from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core import text as core_text
from app.core.db import Db, Row, maybe_one
from app.domains.accounts.service.players import get_player, require_managed_player
from app.domains.accounts.service.visibility import readable_lines_many
from app.domains.chat.service.subtitles import weekly_text
from app.domains.events.service.lists import find_events
from app.domains.events.types import EventSearch
from app.domains.find.repo import find as repo
from app.domains.find.service.cards import (
    KIND_OF,
    anchor_grouped,
    as_coach,
    as_find_card,
    as_person,
    event_card,
    group_class_raws,
    invited_entry,
    next_open_when,
    role_label,
    schedule_line,
    session_raws,
    type_text,
)
from app.domains.find.service.fit import event_fit, fit, fits_when
from app.domains.find.service.slot_search import merge_slot_rows
from app.domains.students.service.groups import rating_text
from app.shared.format_money import format_money
from app.shared.time_display import format_occurrence
from app.shared.wording import FIND_CARD_COPY

if TYPE_CHECKING:
    from app.core.paging import PageRequest
    from app.domains.accounts.types import Actor, Player
    from app.domains.events.types import EventCard
    from app.domains.find.schemas import FindQuery
    from app.domains.find.types import CoachRow, EnrolledPlayer, FindCard, FindLevel, FindResult, FoundPerson, InvitedPlayer, RawCard, UsableSession
    from app.domains.schedule.types import SessionView

FIND_DEFAULT_DAYS = 14
FIND_MAX_WINDOW_DAYS = 90

SESSION_KINDS = ("private", "semi_private", "group", "hitting")


async def _search_player(db: Db, actor: Actor | None, data: FindQuery) -> Player | None:
    if actor is None:
        return None
    if "for_player_id" in data.model_fields_set:
        if data.for_player_id is None:
            return None
        if data.for_player_id:
            return await require_managed_player(db, actor, data.for_player_id)
        return await get_player(db, actor["playerId"])
    return await get_player(db, actor["playerId"])


async def _your_coaches(db: Db, actor: Actor | None) -> list[CoachRow]:
    if actor is None:
        return []
    return await db.query(repo.YOUR_COACHES_SQL, [actor["userId"]])


def _affordable(data: FindQuery, cents: int) -> bool:
    return (data.max_price_cents is None or cents <= data.max_price_cents) and (data.min_price_cents is None or cents >= data.min_price_cents)


async def _usable_sessions(
    db: Db,
    actor: Actor | None,
    data: FindQuery,
    player: Player | None,
    what: set[str],
    at: datetime,
) -> list[UsableSession]:
    kinds = [k for k in SESSION_KINDS if k in what]
    sessions: list[SessionView] = []
    if kinds:
        sessions = await db.query(
            repo.SEARCH_SESSIONS_SQL,
            [
                actor["userId"] if actor else None,
                data.q or None,
                data.area or None,
                kinds,
                data.max_price_cents,
                data.days or None,
                data.times or None,
                data.audience,
                FIND_DEFAULT_DAYS,
                data.min_price_cents,
                data.date_from or None,
                data.date_to or None,
                data.time_from_minutes,
                data.time_to_minutes,
                FIND_MAX_WINDOW_DAYS,
                at,
            ],
        )
    usable: list[UsableSession] = []
    for s in sessions:
        if KIND_OF[s["kind"]] not in what or not _affordable(data, s["priceCents"]) or not fits_when(s["startsAt"], s["timezone"], data.days, data.times):
            continue
        f = await fit(db, s, player)
        if f == "no" or (f == "needsOk" and data.match_level):
            continue
        usable.append({"s": s, "needsOk": f == "needsOk"})
    return usable


async def _event_pool(
    db: Db,
    actor: Actor | None,
    data: FindQuery,
    what: set[str],
    at: datetime,
) -> list[EventCard]:
    event_kinds = [k for k in ("camp", "tournament") if k in what]
    own_slug = None
    if actor and actor["providerId"]:
        own_slug_row = await maybe_one(db, repo.OWN_SLUG_SQL, [actor["providerId"]])
        own_slug = (own_slug_row or {}).get("slug")
    pool: list[EventCard] = []
    for kind in event_kinds:
        search = EventSearch(
            kind="camp" if kind == "camp" else "match",
            area=data.area or None,
            query=data.q or None,
            date_from=data.date_from or None,
            date_to=data.date_to or None,
            time_from_minutes=data.time_from_minutes,
            time_to_minutes=data.time_to_minutes,
            price_range=None if data.min_price_cents is None and data.max_price_cents is None else {"min": data.min_price_cents, "max": data.max_price_cents},
            at=at,
            instant=at,
        )
        for e in await find_events(db, search):
            if own_slug and any(h.get("slug") == own_slug for h in e["hosts"]):
                continue
            if data.audience and (e["audience"] not in (["adults", "all"] if data.audience == "adults" else ["juniors", "all"])):
                continue
            if e["full"] and not e["waitlistOpen"]:
                continue
            if not _affordable(data, e["priceFromCents"]) or (e["firstStartsAt"] and not fits_when(e["firstStartsAt"], e["timezone"], data.days, data.times)):
                continue
            pool.append(e)
    return pool


async def _append_event_raws(
    db: Db,
    data: FindQuery,
    player: Player | None,
    viewer: str | None,
    at: datetime,
    raws: list[RawCard],
    pool: list[EventCard],
) -> dict[str, dict[str, Any]]:
    host_info: dict[str, dict[str, Any]] = {}
    if pool:
        host_slugs = list(dict.fromkeys(h["slug"] for e in pool for h in e["hosts"] if h.get("slug")))
        hosts = await db.query(repo.HOSTS_SQL, [host_slugs, viewer]) if host_slugs else []
        host_info = {h["slug"]: h for h in hosts}
    for e in pool:
        if any((host_info.get(h["slug"] or "") or {}).get("hidden") for h in e["hosts"]):
            continue
        f = await event_fit(db, e, player, at)
        if f == "no" or (f == "needsOk" and data.match_level):
            continue
        kind = "camp" if e["kind"] == "camp" else "tournament"
        card = event_card(e, f == "needsOk")
        price = e["priceFromCents"] or 0
        raws.append(
            {
                "card": card,
                "at": clock.ms(card["startsAt"]) if card["startsAt"] else None,
                "kind": kind,
                "lessonKind": None,
                "capacity": None,
                "spotsLeft": e["spotsLeft"],
                "availability": "waitlist" if e["full"] else "open",
                "dayCount": e["dayCount"] if e["dayCount"] and e["dayCount"] > 0 else None,
                "amountCents": e["priceFromCents"] if price > 0 else None,
                "amountIsFrom": price > 0,
                "target": {"kind": "event", "id": e["id"]},
                "endsAt": None,
                "timezone": e["timezone"],
                "rangeText": card["whenText"] or None,
                "providerId": None,
                "offeringId": None,
                "hostSlug": (e["hosts"][0] if e["hosts"] else {}).get("slug"),
            }
        )
    return host_info


async def _booked_ids(
    db: Db, actor: Actor | None, player: Player | None, shown: list[RawCard]
) -> tuple[set[str], dict[str, list[EnrolledPlayer]], dict[str, int], dict[str, list[InvitedPlayer]]]:
    booked: set[str] = set()
    enrolled: dict[str, list[EnrolledPlayer]] = {}
    waitlist_positions: dict[str, int] = {}
    invited: dict[str, list[InvitedPlayer]] = {}
    if actor:
        fam = await db.query(repo.FAMILY_SQL, [actor["userId"]])
        fam_ids = [pl["id"] for pl in fam]
        if fam_ids:
            first_ids = [r["card"]["sessionId"] for r in shown if r["card"]["sessionId"]]
            grouped_ids = [e["sessionId"] for r in shown for e in (r.get("scheduleEntries") or [])]
            s_ids = list(dict.fromkeys(first_ids + grouped_ids))
            e_ids = list(dict.fromkeys(r["card"]["eventId"] for r in shown if r["card"]["eventId"]))
            if s_ids:
                for r in await db.query(repo.BOOKED_SESSIONS_SQL, [s_ids, fam_ids]):
                    booked.add(r["id"])
                for r in await db.query(repo.ENROLLED_SESSIONS_SQL, [s_ids, fam_ids]):
                    enrolled.setdefault(r["id"], []).append({"playerId": r["playerId"], "name": r["name"]})
                for r in await db.query(repo.INVITED_SESSIONS_SQL, [s_ids, fam_ids]):
                    invited.setdefault(r["id"], []).append(
                        invited_entry(r["playerId"], r["name"], r["bookingId"], r["offerExpiresAt"], r["startsAt"], r["timezone"])
                    )
                if player:
                    for r in await db.query(repo.WAITLIST_POSITIONS_SQL, [s_ids, player["id"]]):
                        waitlist_positions[r["id"]] = r["pos"]
            if e_ids:
                for r in await db.query(repo.BOOKED_EVENTS_SQL, [e_ids, fam_ids]):
                    booked.add(r["id"])
                for r in await db.query(repo.ENROLLED_EVENTS_SQL, [e_ids, fam_ids]):
                    enrolled.setdefault(r["id"], []).append({"playerId": r["playerId"], "name": r["name"]})
    return booked, enrolled, waitlist_positions, invited


def _assemble_cards(
    shown: list[RawCard],
    offerings: dict[str, dict[str, Any]],
    photos: dict[str, str | None],
    booked: set[str],
    enrolled: dict[str, list[EnrolledPlayer]],
    host_info: dict[str, dict[str, Any]],
    waitlist_positions: dict[str, int],
    invited: dict[str, list[InvitedPlayer]],
) -> list[FindCard]:
    session_cards = []
    for r in shown:
        o = offerings.get(r["offeringId"]) if r["offeringId"] else None
        weekly = bool(o and o.get("weekdays"))
        entries = r.get("scheduleEntries") or []
        if entries:
            r, is_booked, present, present_invited = anchor_grouped(r, booked, enrolled, invited)
        else:
            is_booked = r["card"]["sessionId"] in booked if r["card"]["sessionId"] else r["card"]["eventId"] in booked if r["card"]["eventId"] else False
            present = enrolled.get(r["card"]["sessionId"] or "", []) + enrolled.get(r["card"]["eventId"] or "", [])
            present_invited = invited.get(r["card"]["sessionId"] or "", [])
        card = {k: v for k, v in r["card"].items() if k != "startsAt"}
        starts_at = r["card"]["startsAt"]
        dates = [e["startsAt"] for e in entries] or None
        session_cards.append(
            {
                **card,
                "booked": is_booked,
                "enrolled": present,
                "invited": bool(present_invited),
                "invitedPlayers": present_invited,
                "lessonKind": r["lessonKind"],
                "typeText": type_text(r["kind"], r["capacity"], weekly, r["dayCount"]),
                "providerSlug": r["hostSlug"],
                "providerPhotoUrl": photos.get(r["providerId"])
                if r["providerId"]
                else (host_info.get(r["hostSlug"]) or {}).get("photoUrl")
                if r["hostSlug"]
                else None,
                "startsAt": starts_at,
                "endsAt": r["endsAt"],
                "timezone": r["timezone"],
                "rangeText": r["rangeText"],
                "occurrenceText": format_occurrence(starts_at, r["endsAt"], r["timezone"]) if starts_at else None,
                "scheduleText": schedule_line(dates, starts_at, r["endsAt"], r["timezone"], weekly) if dates else None,
                "waitlistPosition": waitlist_positions.get(r["card"]["sessionId"] or ""),
                "capacity": r["capacity"],
                "spotsLeft": r["spotsLeft"],
                "availability": r["availability"],
                "weekly": weekly,
                "recurrence": weekly_text(o["weekdays"], o["startTime"]) if weekly and o else None,
                "dayCount": r["dayCount"],
                "amountCents": r["amountCents"],
                "amountIsFrom": r["amountIsFrom"],
                "target": r["target"],
            }
        )
    return session_cards


async def _people_cards(
    db: Db,
    actor: Actor | None,
    data: FindQuery,
    usable: list[UsableSession],
    what: set[str],
    narrowed: bool,
    at: datetime,
    people: list[Row],
) -> list[FoundPerson]:
    lines = await readable_lines_many(db, actor["userId"] if actor else "", [p["userId"] for p in people])
    wants_coaching = any(k in what for k in ("private", "semi_private", "group"))
    cards = []
    for p in people:
        if not ((wants_coaching and p["offersCoaching"]) or ("hitting" in what and p["offersHitting"])):
            continue
        seen = lines.get(p["userId"], {})
        next_open = next((x["s"] for x in usable if x["s"]["providerId"] == p["providerId"] and x["s"]["capacity"] > x["s"]["seatsTaken"]), None)
        if narrowed and next_open is None:
            continue
        rate_index = [i for i, k in enumerate(("private", "semi_private", "group", "hitting")) if k in what]
        rates = [p["rates"][i] for i in rate_index if p["rates"][i] is not None and p["rates"][i] > 0]
        cards.append(
            {
                "providerId": p["providerId"],
                "slug": p["slug"],
                "target": {"kind": "provider", "slug": p["slug"], "userId": None, "href": f"/p/{p['slug']}"},
                "name": p["name"],
                "photoUrl": p["photoUrl"],
                "roleLabel": role_label(p),
                "rating": rating_text(p) if seen.get("rating", True) else None,
                "area": p["area"] if seen.get("city", True) else None,
                "fromText": core_text.fill(FIND_CARD_COPY["from"], price=format_money(min(rates))) if rates else None,
                "nextOpenAt": next_open["startsAt"] if next_open else None,
                "nextOpenText": core_text.fill(FIND_CARD_COPY["nextOpen"], when=next_open_when(next_open["startsAt"], next_open["timezone"]))
                if next_open
                else None,
            }
        )
    cards.sort(key=lambda c: (clock.ms(c["nextOpenAt"]) if c["nextOpenAt"] else float("inf"), core_text.sort_key(c["name"])))
    return cards


async def find_search(db: Db, actor: Actor | None, data: FindQuery, page: PageRequest | None = None) -> FindResult:
    player = await _search_player(db, actor, data)
    what: set[str] = set(data.what) if data.what else {"private", "semi_private", "group", "hitting", "camp", "tournament"}
    ranged = "date_from" in data.model_fields_set or "time_from_minutes" in data.model_fields_set or "min_price_cents" in data.model_fields_set
    narrowed = bool((data.what or []) or (data.days or []) or (data.times or []) or data.max_price_cents is not None or ranged)
    viewer = actor["userId"] if actor else None
    at = clock.business_now()
    usable = await _usable_sessions(db, actor, data, player, what, at)
    seen = await readable_lines_many(db, viewer or "", [u["s"]["providerUserId"] for u in usable])
    raws = session_raws(usable, seen)
    host_info = await _append_event_raws(db, data, player, viewer, at, raws, await _event_pool(db, actor, data, what, at))
    person_rows = await db.query(repo.PEOPLE_SQL, [viewer, data.q or None, data.area or None, at])
    raws = await merge_slot_rows(db, actor, data, player, what, at, person_rows, raws)
    raws.sort(key=lambda r: r["at"] if r["at"] is not None else float("inf"))
    raws = group_class_raws(raws)
    card_kinds = set(data.what) if data.what else {*SESSION_KINDS, "camp", "tournament"}
    shown = [r for r in raws if r["kind"] in card_kinds][:50]
    offering_rows = (
        await db.query(
            repo.OFFERING_ROWS_SQL,
            [[r["offeringId"] for r in shown if r["offeringId"]]],
        )
        if any(r["offeringId"] for r in shown)
        else []
    )
    offerings = {o["id"]: o for o in offering_rows}
    photo_rows = (
        await db.query(
            repo.PHOTO_ROWS_SQL,
            [[r["providerId"] for r in shown if r["providerId"]]],
        )
        if any(r["providerId"] for r in shown)
        else []
    )
    photos = {p["id"]: p["photoUrl"] for p in photo_rows}
    booked, enrolled, waitlist_positions, invited = await _booked_ids(db, actor, player, shown)
    level: FindLevel | None = {"forName": player["displayName"], "text": rating_text(player)} if player else None
    people = [as_person(c) for c in (await _people_cards(db, actor, data, usable, what, narrowed, at, person_rows))[:50]]
    sessions = [as_find_card(c) for c in _assemble_cards(shown, offerings, photos, booked, enrolled, host_info, waitlist_positions, invited)]
    if page is None:
        return {
            "level": level,
            "yourCoaches": [as_coach(c) for c in await _your_coaches(db, actor)],
            "people": people,
            "sessions": sessions,
            "nextCursor": None,
        }
    place = page.place if isinstance(page.place, list) and len(page.place) == 2 else [0, 0]
    at_people, at_sessions = place
    people_part = people[at_people : at_people + page.limit]
    sessions_part = sessions[at_sessions : at_sessions + page.limit]
    ahead = [at_people + len(people_part), at_sessions + len(sessions_part)]
    cursor = None if ahead[0] >= len(people) and ahead[1] >= len(sessions) else page.next_cursor(ahead)
    return {
        "level": level,
        "yourCoaches": [as_coach(c) for c in await _your_coaches(db, actor)],
        "people": people_part,
        "sessions": sessions_part,
        "nextCursor": cursor,
    }
