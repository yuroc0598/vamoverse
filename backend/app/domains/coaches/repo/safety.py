from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one

if TYPE_CHECKING:
    from app.domains.coaches.types import PendingSafety


async def submit(db: Db, provider_id: str, evidence: str) -> list[dict]:
    return await db.query(
        """UPDATE providers p SET safety_status = 'pending', safety_evidence = $2, safety_reviewed_at = NULL, safety_reviewed_by = NULL, updated_at = now()
     FROM users u WHERE p.id = $1 AND u.id = p.user_id AND p.safety_status <> 'verified' RETURNING u.display_name AS name""",
        [provider_id, evidence],
    )


async def admin_ids(db: Db) -> list[str]:
    return [r["id"] for r in await db.query("SELECT id FROM users WHERE is_admin")]


async def pending(db: Db) -> list[PendingSafety]:
    return await db.query(
        """SELECT p.id AS "providerId", u.display_name AS name, u.email, p.safety_evidence AS evidence, p.updated_at AS "submittedAt"
     FROM providers p JOIN users u ON u.id = p.user_id WHERE p.safety_status = 'pending' ORDER BY p.updated_at, p.id"""
    )


async def review(db: Db, provider_id: str, admin_user_id: str, approve: bool) -> dict | None:
    return await maybe_one(
        db,
        """UPDATE providers SET safety_status = $3, safety_reviewed_at = now(), safety_reviewed_by = $2, updated_at = now()
     WHERE id = $1 AND safety_status = 'pending' RETURNING user_id AS "userId"
""",
        [provider_id, admin_user_id, "verified" if approve else "rejected"],
    )
