from datetime import datetime
from typing import Literal

from app.core import clock
from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.service.players import junior_for_price, require_managed_player
from app.domains.accounts.types import Actor
from app.domains.availability.repo import open as repo
from app.domains.availability.schemas import Role
from app.domains.availability.service.derive import days_input, read_availability
from app.domains.availability.service.slot_token import court_tag, sign_slot
from app.domains.availability.service.wall import day_bounds, wall_to_instant
from app.domains.availability.types import OpenDay, OpenHead, OpenSlot, OpenTimes, ProviderTerms, SlotSearch, TermsChoice
from app.domains.coaches.service.profile import require_public_provider
from app.domains.students.service.blocks import either_blocked
from app.shared.format import format_money
from app.shared.time import add_days, today_in, zoned_parts


async def provider_terms(db: Db, provider_id: str) -> ProviderTerms:
    row = await repo.provider_terms_row(db, provider_id)
    if row is None:
        raise RuntimeError("provider is missing")
    return row


def terms_for(terms: ProviderTerms, role: Literal["private", "hitting"], *, junior: bool) -> TermsChoice:
    if role == "private":
        price = terms["rateJuniorPrivate"] if junior and terms["rateJuniorPrivate"] is not None else terms["ratePrivate"]
        return {"minutes": terms["privateMinutes"], "priceCents": price, "offered": terms["offersCoaching"]}
    return {"minutes": terms["hittingMinutes"], "priceCents": terms["rateHitting"], "offered": terms["offersHitting"]}


def resolve_book_role(terms: ProviderTerms, asked: Literal["private", "hitting"] | None) -> Literal["private", "hitting"] | None:
    if asked is not None:
        return asked
    if terms["offersCoaching"] and terms["offersHitting"]:
        return None
    if terms["offersCoaching"]:
        return "private"
    if terms["offersHitting"]:
        return "hitting"
    return None


def neutral_days(head: OpenHead, dates: list[str], reason: str) -> OpenTimes:
    return {
        **head,
        "lengthMinutes": None,
        "priceCents": None,
        "priceText": None,
        "canBook": {"ok": False, "reason": reason},
        "days": [{"date": d, "slots": []} for d in dates],
        "nextAvailableDate": None,
    }


def day_open_slots(query: SlotSearch) -> list[OpenSlot]:
    slots: list[OpenSlot] = []
    if query.day["state"] != "known":
        return slots
    bounds = day_bounds(query.day["date"], query.zone)
    bounds_start = clock.ms(bounds["startsAt"])
    bounds_end = clock.ms(bounds["endsAt"])
    for occurrence in query.day["occurrences"]:
        if occurrence["court"]["state"] != "resolved":
            continue
        for fragment in occurrence["fragments"]:
            if not fragment["bookable"]:
                continue
            a_ms = clock.ms(datetime.fromisoformat(fragment["startsAt"]))
            b_ms = clock.ms(datetime.fromisoformat(fragment["endsAt"]))
            for hour in range(24):
                wall = f"{hour:02d}:00"
                instant = wall_to_instant(query.day["date"], wall, query.zone)
                instant_ms = clock.ms(instant)
                local = zoned_parts(instant, query.zone)
                if str(local["date"]) != query.day["date"] or str(local["time"])[:5] != wall:
                    continue
                if instant_ms < bounds_start or instant_ms >= bounds_end or instant_ms < a_ms or instant_ms + query.length > b_ms or instant_ms <= query.now_ms:
                    continue
                starts_at = clock.iso(instant)
                if any(x["startsAt"] == starts_at for x in slots):
                    continue
                ends_at = clock.iso(clock.from_ms(instant_ms + query.length))
                slots.append(
                    {
                        "slotToken": sign_slot(
                            {
                                "p": query.provider_id,
                                "r": query.role,
                                "s": starts_at,
                                "e": ends_at,
                                "c": court_tag(occurrence["court"]["id"]) if occurrence["court"]["id"] else None,
                                "$": query.price,
                                "m": query.minutes,
                            }
                        ),
                        "startsAt": starts_at,
                        "endsAt": ends_at,
                        "courtId": occurrence["court"]["id"] if query.own else None,
                        "courtName": occurrence["court"]["name"],
                        "priceCents": query.price,
                        "priceText": format_money(query.price),
                    }
                )
    slots.sort(key=lambda x: x["startsAt"])
    return slots


async def open_availability(
    db: Db,
    actor: Actor | None,
    slug: str,
    role: Role | None = None,
    from_: str | None = None,
    days: int | None = None,
    for_player_id: str | None = None,
    now: datetime | None = None,
) -> OpenTimes:
    at = clock.business_now() if now is None else now
    provider = await require_public_provider(db, slug, actor["userId"] if actor else "")
    zone = provider["timezone"]
    today = today_in(zone, at)
    total_days = days if days is not None else 42
    start = from_ if from_ is not None and from_ > today else today
    to = add_days(start, total_days - 1)
    terms = await provider_terms(db, provider["id"])
    role = resolve_book_role(terms, role)
    if role is None and terms["offersCoaching"] and terms["offersHitting"]:
        raise fail.bad_request("Choose private lessons or paid hitting.", {"reason": "role_required", "field": "role"})
    if for_player_id is not None:
        if actor is None:
            raise fail.unauthorized()
        player = await require_managed_player(db, actor, for_player_id)
    else:
        player = None
    dates = [add_days(start, i) for i in range(total_days)]
    head: OpenHead = {
        "provider": {"slug": provider["slug"], "name": provider["displayName"], "photoUrl": provider["avatarUrl"]},
        "role": role,
        "timezone": zone,
        "today": today,
    }
    if role is None:
        return neutral_days(head, dates, "unavailable")
    own = actor is not None and actor.get("providerId") is not None and actor["providerId"] == provider["id"]
    if not own and actor is not None and await either_blocked(db, actor["userId"], terms["userId"]):
        return neutral_days(head, dates, "unavailable")
    child = player is not None and player.get("guardianUserId") is not None
    t = terms_for(terms, role, junior=player is not None and junior_for_price(player, today))
    if not t["offered"] or t["minutes"] is None or t["priceCents"] is None:
        return neutral_days(head, dates, "unavailable")
    if not own and child and terms["safety"] != "verified":
        return neutral_days(head, dates, "unavailable")
    minutes: int = t["minutes"]
    price: int = t["priceCents"]
    read = await read_availability(db, provider["id"], days_input(start, to, role), at, project_empty_virtual=True)
    length = minutes * 60_000
    now_ms = clock.ms(at)
    day_list: list[OpenDay] = [
        {
            "date": day["date"],
            "slots": day_open_slots(
                SlotSearch(
                    day=day,
                    zone=zone,
                    length=length,
                    price=price,
                    minutes=minutes,
                    provider_id=provider["id"],
                    role=role,
                    own=own,
                    now_ms=now_ms,
                )
            ),
        }
        for day in read["days"]
    ]
    next_date = next((d["date"] for d in day_list if d["slots"]), None)
    return {
        **head,
        "lengthMinutes": minutes,
        "priceCents": price,
        "priceText": format_money(price),
        "canBook": {"ok": not own, "reason": "own_profile" if own else None},
        "days": day_list,
        "nextAvailableDate": next_date,
    }
