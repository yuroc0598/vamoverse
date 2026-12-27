from app.core.db import Db, maybe_one


async def blocks_any(db: Db, provider_id: str, user_ids: list[str]) -> bool:
    return (
        await maybe_one(
            db,
            """SELECT 1 WHERE EXISTS (SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = ANY($2::text[]))
       OR EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = (SELECT user_id FROM providers WHERE id = $1) AND ub.blocked_user_id = ANY($2::text[]))
        OR (ub.blocker_user_id = ANY($2::text[]) AND ub.blocked_user_id = (SELECT user_id FROM providers WHERE id = $1)))""",
            [provider_id, user_ids],
        )
        is not None
    )
