from app.core.db import Db, maybe_one
from app.domains.availability.types import ProviderTerms


async def provider_terms_row(db: Db, provider_id: str) -> ProviderTerms | None:
    return await maybe_one(
        db,
        """SELECT user_id AS "userId", offers_coaching AS "offersCoaching", offers_hitting AS "offersHitting", private_minutes AS "privateMinutes",
       hitting_minutes AS "hittingMinutes", rate_private_cents AS "ratePrivate", rate_junior_private_cents AS "rateJuniorPrivate", rate_hitting_cents AS "rateHitting", safety_status AS safety, timezone,
       cancel_window_hours AS "cancelWindowHours", late_cancel_fee_pct AS "lateCancelFeePct"
     FROM providers WHERE id = $1""",
        [provider_id],
    )


async def provider_cancel_policy(db: Db, provider_id: str) -> dict | None:
    return await maybe_one(
        db,
        """SELECT pr.cancel_window_hours AS "windowHours", pr.late_cancel_fee_pct AS "feePct", pr.timezone AS "timeZone", u.display_name AS "coachName"
     FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1""",
        [provider_id],
    )
