from __future__ import annotations

from typing import TypedDict

from app.core.db import Db
from app.domains.students.repo.picker_display import picker_guardian_sql, picker_provider_sql, picker_role_sql, picker_self_level_cols, picker_self_level_sql

COACHES_OF = """SELECT DISTINCT pr.id AS "providerId", pr.user_id AS "userId", u.display_name AS name, u.username, COALESCE(pr.home_area, u.city) AS area,
       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting"
     FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id
     WHERE c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1
       AND NOT EXISTS (SELECT 1 FROM provider_blocks bl WHERE bl.provider_id = pr.id AND bl.user_id = $1)
     ORDER BY name, pr.id"""

FAMILIES_OF = """SELECT u.id AS "userId", u.display_name AS "contactName", u.username, u.city AS area,
       array_agg(p.display_name ORDER BY p.guardian_user_id IS NOT NULL, p.display_name) AS names,
       array_agg(p.id ORDER BY p.guardian_user_id IS NOT NULL, p.display_name) AS ids,
       bool_or(p.guardian_user_id IS NOT NULL) AS "hasJunior"
     FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id)
     WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL GROUP BY u.id, u.display_name, u.username, u.city ORDER BY u.display_name"""

FAMILY_LEVELS = """SELECT p.id, p.guardian_user_id IS NOT NULL AS junior, p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier
     FROM players p WHERE p.id = ANY($1)"""


OTHERS_OF = f"""SELECT u.id AS "userId", u.display_name AS name, u.username, u.city AS area, {picker_self_level_cols()},
       {picker_role_sql(picker_provider_sql("u.id"), "false", picker_guardian_sql("u.id"), "NULL")}
     FROM connections c JOIN users u ON u.id = CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END
     {picker_self_level_sql("u.id")}
     WHERE (c.user_a = $1 OR c.user_b = $1)
       AND NOT EXISTS (SELECT 1 FROM clients cl JOIN players p ON p.id = cl.player_id JOIN providers pr ON pr.id = cl.provider_id
         WHERE cl.status = 'active' AND p.removed_at IS NULL AND ((pr.user_id = u.id AND (p.user_id = $1 OR p.guardian_user_id = $1)) OR (pr.user_id = $1 AND (p.user_id = u.id OR p.guardian_user_id = u.id))))
       AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = u.id) OR (ub.blocker_user_id = u.id AND ub.blocked_user_id = $1))
     ORDER BY u.display_name, u.id"""


COUNTERPARTS = """SELECT c.id, pr.user_id AS "providerUser", c.direct_user_id AS "directUser" FROM conversations c
       LEFT JOIN providers pr ON pr.id = c.provider_id WHERE c.id = ANY($1::text[])"""

PLAYER_USERS = """SELECT id, COALESCE(user_id, guardian_user_id) AS "user" FROM players WHERE id = ANY($1::text[])"""

PROVIDER_USERS = """SELECT id, user_id AS "user" FROM providers WHERE id = ANY($1::text[])"""

EITHER_BLOCKED_ANY = """SELECT o AS "other" FROM UNNEST($2::text[]) AS o WHERE EXISTS (
       SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = o) OR (ub.blocker_user_id = o AND ub.blocked_user_id = $1))
       OR EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id
       WHERE (pr.user_id = $1 AND pb.user_id = o) OR (pr.user_id = o AND pb.user_id = $1))"""


class FamilyLevel(TypedDict):
    id: str
    junior: bool
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None
    tier: str | None


async def family_levels(db: Db, ids: list[str]) -> list[FamilyLevel]:
    return await db.query(FAMILY_LEVELS, [ids]) if ids else []


FOUND_KIDS = """SELECT id, display_name AS name, guardian_user_id AS "guardian" FROM players
     WHERE guardian_user_id = ANY($1::text[]) AND removed_at IS NULL
     ORDER BY COALESCE(date_part('year', birth_date)::int, birth_year), display_name, id"""

COACHED_IDS = """SELECT player_id AS id FROM clients WHERE provider_id = $1 AND player_id = ANY($2::text[]) AND status = 'active'"""
