from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db

if TYPE_CHECKING:
    from app.domains.coaches.types import Certification

COLUMNS = """c.id, c.name, c.level, c.year_earned AS "yearEarned", c.expires_on AS "expiresOn", c.proof_url AS "proofUrl",
  (c.expires_on IS NOT NULL AND c.expires_on < (now() AT TIME ZONE pr.timezone)::date) AS expired"""


async def list_all(db: Db, provider_id: str) -> list[Certification]:
    return await db.query(
        f"""SELECT {COLUMNS} FROM provider_certifications c JOIN providers pr ON pr.id = c.provider_id
     WHERE c.provider_id = $1 ORDER BY c.year_earned DESC NULLS LAST, c.created_at DESC, c.id""",
        [provider_id],
    )


async def update(db: Db, certification_id: str, provider_id: str, values: list[object]) -> list[dict]:
    return await db.query(
        """UPDATE provider_certifications SET name = $3, level = $4, year_earned = $5, expires_on = $6, proof_url = $7, updated_at = now()
       WHERE id = $1 AND provider_id = $2 RETURNING id""",
        [certification_id, provider_id, *values],
    )


async def lock_provider(db: Db, provider_id: str) -> None:
    await db.query("SELECT 1 FROM providers WHERE id = $1 FOR UPDATE", [provider_id])


async def count(db: Db, provider_id: str) -> int:
    rows = await db.query("SELECT count(*)::int AS n FROM provider_certifications WHERE provider_id = $1", [provider_id])
    return rows[0]["n"]


async def insert(db: Db, certification_id: str, provider_id: str, values: list[object]) -> None:
    await db.query(
        """INSERT INTO provider_certifications (id, provider_id, name, level, year_earned, expires_on, proof_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7)""",
        [certification_id, provider_id, *values],
    )


async def delete(db: Db, provider_id: str, certification_id: str) -> list[dict]:
    return await db.query("DELETE FROM provider_certifications WHERE id = $1 AND provider_id = $2 RETURNING id", [certification_id, provider_id])


async def expiring(db: Db, days: int) -> list[dict]:
    return await db.query(
        """SELECT c.id, pr.user_id AS "userId", c.name, c.expires_on AS "expiresOn", pr.timezone
     FROM provider_certifications c JOIN providers pr ON pr.id = c.provider_id
     WHERE c.expires_on IS NOT NULL
       AND c.expires_on >= (now() AT TIME ZONE pr.timezone)::date
       AND c.expires_on <= (now() AT TIME ZONE pr.timezone)::date + $1::int""",
        [days],
    )
