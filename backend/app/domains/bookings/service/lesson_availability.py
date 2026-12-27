from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.players import junior_for_price, list_family
from app.domains.availability.service.open import open_availability, provider_terms, terms_for
from app.domains.bookings.repo import lesson_requests as repo
from app.domains.bookings.service import request_versions as versions
from app.domains.coaches.service.profile import require_public_provider
from app.domains.students.service.blocks import either_blocked
from app.shared.time import today_in

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import LessonAvailability


async def terms_or_complain(t: Db, provider_id: str, kind: str | None, player: Any) -> tuple[Any, str]:
    terms = await provider_terms(t, provider_id)
    if kind is None:
        if terms["offersCoaching"] and not terms["offersHitting"]:
            kind = "private"
        elif terms["offersHitting"] and not terms["offersCoaching"]:
            kind = "hitting"
        else:
            raise fail.bad_request("Choose private lessons or paid hitting.", {"reason": "role_required"})
    picked = terms_for(terms, kind, junior=junior_for_price(player, today_in(terms["timezone"])))  # type: ignore[arg-type]
    if not picked["offered"] or picked["minutes"] is None or picked["priceCents"] is None:
        raise fail.bad_request("This coach doesn’t offer that.", {"reason": "kind_not_offered"})
    return terms, kind


async def has_open_times(db: Db, actor: Actor | None, provider_id: str, kind: str) -> bool:
    slug_row = await maybe_one(db, repo.PROVIDER_SLUG, [provider_id])
    if slug_row is None:
        raise fail.not_found("Coach")
    found = await open_availability(db, actor, slug_row["slug"], kind, days=42)  # type: ignore[arg-type]
    return any(day["slots"] for day in found["days"])


async def read_availability(db: Db, actor: Actor, provider_id: str | None, slug: str | None) -> LessonAvailability:
    if provider_id is None:
        if not slug:
            raise fail.bad_request("Name a coach.", {"reason": "coach_required"})
        provider = await require_public_provider(db, slug)
        provider_id = provider["id"]
    else:
        slug_row = await maybe_one(db, repo.PROVIDER_SLUG, [provider_id])
        if slug_row is None:
            raise fail.not_found("Coach")
        provider = await require_public_provider(db, slug_row["slug"])
    terms = await provider_terms(db, provider_id)
    coach_user = terms["userId"]
    if await either_blocked(db, actor["userId"], coach_user):
        raise fail.forbidden("You can’t reach this coach right now.", {"reason": "blocked"})
    kind: str | None = None
    if terms["offersCoaching"] and not terms["offersHitting"]:
        kind = "private"
    elif terms["offersHitting"] and not terms["offersCoaching"]:
        kind = "hitting"
    if kind is None:
        raise fail.bad_request("Choose private lessons or paid hitting.", {"reason": "role_required"})
    picked = terms_for(terms, kind, junior=False)  # type: ignore[arg-type]
    open_now = await has_open_times(db, actor, provider_id, kind)
    players = []
    for member in await list_family(db, actor):
        asked = await maybe_one(db, repo.OPEN_FOR, [provider_id, member["id"], clock.business_now()])
        junior = member["guardianUserId"] is not None
        players.append(
            {
                "playerId": member["id"],
                "name": member["displayName"],
                "junior": junior,
                "lengthMinutes": picked["minutes"],
                "priceCents": terms_for(terms, kind, junior=junior_for_price(member, today_in(provider["timezone"])))["priceCents"],  # type: ignore[arg-type]
                "alreadyAsked": asked is not None,
                "requestId": asked["id"] if asked else None,
            }
        )
    return {
        "coachProviderId": provider_id,
        "coachName": provider["displayName"],
        "version": versions.mint({"coach": provider_id, "kind": kind, "open": open_now}),
        "hasOpenTimes": open_now,
        "players": players,  # type: ignore[typeddict-item]
    }
