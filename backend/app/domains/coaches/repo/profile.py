from __future__ import annotations

from typing import TYPE_CHECKING, Any, TypedDict

from app.core.db import Db, maybe_one

MIRROR_ABOUT_ME = "UPDATE users u SET about_me = $2 FROM providers p WHERE p.id = $1 AND p.user_id = u.id"

if TYPE_CHECKING:
    from app.domains.coaches.types import ProviderSettings


class PublicProviderRow(TypedDict):
    id: str
    slug: str
    ownerId: str
    displayName: str
    username: str
    avatarUrl: str | None
    offersCoaching: bool
    offersHitting: bool
    headline: str | None
    bio: str | None
    roleLabel: str | None
    homeArea: str | None
    aboutMe: str | None
    timezone: str
    ratePrivateCents: int | None
    rateJuniorPrivateCents: int | None
    rateSemiPrivateCents: int | None
    rateGroupCents: int | None
    rateHittingCents: int | None
    privateMinutes: int | None
    hittingMinutes: int | None
    cancelWindowHours: float
    lateCancelFeePct: int
    noShowFeePct: int
    safetyVerified: bool
    acceptsPayments: bool
    tier: Any
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None


PROVIDER_COLUMNS = """pr.id, pr.user_id AS "userId", pr.slug, u.display_name AS "displayName",
  pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting", pr.headline, pr.bio,
  pr.role_label AS "roleLabel",
  pr.home_area AS "homeArea", pr.timezone, pr.rate_private_cents AS "ratePrivateCents", pr.rate_junior_private_cents AS "rateJuniorPrivateCents",
  pr.rate_semi_private_cents AS "rateSemiPrivateCents", pr.rate_group_cents AS "rateGroupCents", pr.group_capacity AS "groupCapacity",
  pr.rate_hitting_cents AS "rateHittingCents", pr.private_minutes AS "privateMinutes", pr.hitting_minutes AS "hittingMinutes",
  pr.show_credentials AS "showCredentials", pr.show_upcoming AS "showUpcoming", pr.cancel_window_hours AS "cancelWindowHours",
  pr.late_cancel_fee_pct AS "lateCancelFeePct", pr.no_show_fee_pct AS "noShowFeePct", pr.listed,
  pr.plan, pr.plan_status AS "planStatus", pr.charges_enabled AS "chargesEnabled",
  pr.payouts_enabled AS "payoutsEnabled", pr.stripe_account_id AS "stripeAccountId", pr.safety_status AS "safetyStatus"
"""


async def get_provider(db: Db, provider_id: str) -> ProviderSettings | None:
    return await maybe_one(
        db,
        f"SELECT {PROVIDER_COLUMNS} FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1",
        [provider_id],
    )


async def get_timezone(db: Db, provider_id: str) -> str | None:
    row = await maybe_one(db, "SELECT timezone FROM providers WHERE id = $1", [provider_id])
    return row["timezone"] if row else None


async def exists(db: Db, provider_id: str) -> bool:
    return await maybe_one(db, "SELECT id FROM providers WHERE id = $1", [provider_id]) is not None


async def display_name(db: Db, provider_id: str) -> str | None:
    row = await maybe_one(
        db,
        "SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1",
        [provider_id],
    )
    return row["name"] if row else None


async def coach_name(db: Db, provider_id: str) -> str | None:
    row = await maybe_one(
        db,
        "SELECT u.display_name AS name FROM providers p JOIN users u ON u.id = p.user_id WHERE p.id = $1",
        [provider_id],
    )
    return row["name"] if row else None


async def public_row(db: Db, slug: str) -> PublicProviderRow | None:
    return await maybe_one(
        db,
        """SELECT pr.id, pr.slug, pr.user_id AS "ownerId", u.display_name AS "displayName", u.username AS "username", u.avatar_url AS "avatarUrl",
       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting", pr.headline, pr.bio,
       pr.role_label AS "roleLabel",
       pr.home_area AS "homeArea", u.about_me AS "aboutMe", pr.timezone, pr.rate_private_cents AS "ratePrivateCents", pr.rate_junior_private_cents AS "rateJuniorPrivateCents",
       pr.rate_semi_private_cents AS "rateSemiPrivateCents", pr.rate_group_cents AS "rateGroupCents",
       pr.rate_hitting_cents AS "rateHittingCents", pr.private_minutes AS "privateMinutes", pr.hitting_minutes AS "hittingMinutes",
       pr.cancel_window_hours AS "cancelWindowHours",
       pr.late_cancel_fee_pct AS "lateCancelFeePct", pr.no_show_fee_pct AS "noShowFeePct",
       pr.safety_status = 'verified' AS "safetyVerified", pr.charges_enabled AS "acceptsPayments",
       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier
     FROM providers pr JOIN users u ON u.id = pr.user_id LEFT JOIN players pl ON pl.user_id = pr.user_id WHERE pr.slug = $1""",
        [slug.lower()],
    )


async def insert_provider(db: Db, provider_id: str, user_id: str, slug: str, coaching: bool, hitting: bool) -> list[dict]:
    return await db.query(
        """INSERT INTO providers (id, user_id, slug, offers_coaching, offers_hitting) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (slug) DO NOTHING RETURNING id""",
        [provider_id, user_id, slug, coaching, hitting],
    )
