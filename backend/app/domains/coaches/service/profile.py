from __future__ import annotations

import re
import unicodedata
from typing import TYPE_CHECKING

from app.core.db import Db, update_row
from app.core.errors import fail, is_unique_violation
from app.core.ids import new_id
from app.core.text import cut
from app.core.unset import UNSET
from app.domains.accounts.service.players import player_ratings
from app.domains.accounts.service.setup_state import maybe_close_provider_setup
from app.domains.accounts.service.visibility import readable_lines
from app.domains.coaches.repo import profile as repo
from app.domains.coaches.service.certifications import list_public_certifications
from app.domains.coaches.types import ProviderSettings, PublicProvider
from app.shared.wording import FIND_CARD_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.coaches.schemas import CoachSettingsChanges


async def provider_time_zone(db: Db, provider_id: str) -> str:
    timezone = await repo.get_timezone(db, provider_id)
    if timezone is None:
        raise fail.not_found("Coach")
    return timezone


async def require_provider(db: Db, provider_id: str) -> ProviderSettings:
    provider = await repo.get_provider(db, provider_id)
    if provider is None:
        raise fail.not_found("Coach")
    return provider


def slugify(name: str) -> str:
    base = unicodedata.normalize("NFKD", name)
    base = re.sub(r"[\u0300-\u036f]", "", base).lower()
    base = re.sub(r"\A-+|-+\Z", "", re.sub(r"[^a-z0-9]+", "-", base))[:32]
    return base if len(base) >= 3 else f"pro-{base or 'coach'}"


async def create_provider(db: Db, actor: Actor, *, offers_coaching: bool, offers_hitting: bool) -> str:
    if actor["providerId"]:
        await update_row(
            db,
            "providers",
            actor["providerId"],
            {"offers_coaching": offers_coaching, "offers_hitting": offers_hitting},
        )
        return actor["providerId"]
    if not actor["adultConfirmed"]:
        raise fail.forbidden("Coaches and hitters must be adults.")
    base = slugify(actor["displayName"])
    for attempt in range(20):
        slug = base if attempt == 0 else f"{base}-{attempt + 1}"
        rows = await repo.insert_provider(db, new_id("pro"), actor["userId"], slug, offers_coaching, offers_hitting)
        if rows:
            return rows[0]["id"]
    raise fail.conflict("Could not create a profile link. Try again.")


async def update_provider(db: Db, provider_id: str, data: CoachSettingsChanges) -> ProviderSettings:
    current = await require_provider(db, provider_id)
    sent = data.model_fields_set
    coaching = data.offers_coaching if "offers_coaching" in sent else current["offersCoaching"]
    hitting = data.offers_hitting if "offers_hitting" in sent else current["offersHitting"]
    if not coaching and not hitting:
        raise fail.bad_request("Offer coaching, paid hitting, or both.")

    def value(name: str) -> object:
        return getattr(data, name) if name in sent else UNSET

    try:
        await update_row(
            db,
            "providers",
            provider_id,
            {
                "slug": value("slug"),
                "offers_coaching": value("offers_coaching"),
                "offers_hitting": value("offers_hitting"),
                "headline": value("headline"),
                "bio": value("bio"),
                "role_label": value("role_label"),
                "home_area": value("home_area"),
                "timezone": value("timezone"),
                "rate_private_cents": value("rate_private_cents"),
                "rate_junior_private_cents": value("rate_junior_private_cents"),
                "rate_semi_private_cents": value("rate_semi_private_cents"),
                "rate_group_cents": value("rate_group_cents"),
                "group_capacity": value("group_capacity"),
                "rate_hitting_cents": value("rate_hitting_cents"),
                "private_minutes": value("private_minutes"),
                "hitting_minutes": value("hitting_minutes"),
                "cancel_window_hours": value("cancel_window_hours"),
                "late_cancel_fee_pct": value("late_cancel_fee_pct"),
                "no_show_fee_pct": value("no_show_fee_pct"),
                "listed": value("listed"),
            },
        )
    except Exception as error:
        if is_unique_violation(error, "providers_slug_key"):
            raise fail.conflict("That profile link is taken.") from error
        raise
    if "bio" in sent:
        await db.query(repo.MIRROR_ABOUT_ME, [provider_id, cut(data.bio, 0, 500) if data.bio is not None else None])
    await maybe_close_provider_setup(db, provider_id)
    return await require_provider(db, provider_id)


def default_provider_role_label(offers_coaching: bool, offers_hitting: bool) -> str:
    if offers_coaching and offers_hitting:
        return FIND_CARD_COPY["both"]
    if offers_coaching:
        return FIND_CARD_COPY["coach"]
    return FIND_CARD_COPY["hitter"]


async def require_public_provider(db: Db, slug: str, reader_id: str = "") -> PublicProvider:
    row = await repo.public_row(db, slug)
    if row is None:
        raise fail.not_found("Coach")
    lines = await readable_lines(db, reader_id, row["ownerId"])
    ratings = player_ratings(row) if lines["rating"] else []
    intro = (row["bio"] or row["aboutMe"]) if lines["aboutMe"] else None
    prices = lines["prices"]
    return {
        "id": row["id"],
        "slug": row["slug"],
        "displayName": row["displayName"],
        "username": row["username"],
        "avatarUrl": row["avatarUrl"],
        "offersCoaching": row["offersCoaching"],
        "offersHitting": row["offersHitting"],
        "headline": row["headline"],
        "bio": intro,
        "roleLabel": row["roleLabel"] if row["roleLabel"] is not None else default_provider_role_label(row["offersCoaching"], row["offersHitting"]),
        "homeArea": row["homeArea"] if lines["city"] else None,
        "aboutMe": intro,
        "timezone": row["timezone"],
        "ratePrivateCents": row["ratePrivateCents"] if prices else None,
        "rateJuniorPrivateCents": row["rateJuniorPrivateCents"] if prices else None,
        "rateSemiPrivateCents": row["rateSemiPrivateCents"] if prices else None,
        "rateGroupCents": row["rateGroupCents"] if prices else None,
        "rateHittingCents": row["rateHittingCents"] if prices else None,
        "privateMinutes": row["privateMinutes"] if prices else None,
        "hittingMinutes": row["hittingMinutes"] if prices else None,
        "cancelWindowHours": row["cancelWindowHours"],
        "lateCancelFeePct": row["lateCancelFeePct"],
        "noShowFeePct": row["noShowFeePct"],
        "safetyVerified": row["safetyVerified"],
        "acceptsPayments": row["acceptsPayments"],
        "certifications": await list_public_certifications(db, row["id"]) if lines["credentials"] else [],
        "ratings": ratings,
        "tier": row["tier"] if lines["rating"] else None,
    }
