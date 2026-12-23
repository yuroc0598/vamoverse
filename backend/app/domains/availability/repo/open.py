from app.core.db import Db, maybe_one
from app.domains.availability.types import ProviderTerms


async def provider_terms_row(db: Db, provider_id: str) -> ProviderTerms | None:
    return await maybe_one(
        db,
        """SELECT user_id AS "userId", offers_coaching AS "offersCoaching", offers_hitting AS "offersHitting", private_minutes AS "privateMinutes",
       hitting_minutes AS "hittingMinutes", rate_private_cents AS "ratePrivate", rate_hitting_cents AS "rateHitting", safety_status AS safety
     FROM providers WHERE id = $1""",
        [provider_id],
    )
