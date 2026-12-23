from typing import Any, Literal

from app.core.db import Db, maybe_one


async def current_url(db: Db, table: Literal["users", "players"], row_id: str, only_live: bool) -> dict[str, Any] | None:
    return await maybe_one(
        db,
        f"SELECT avatar_url AS url FROM {table} WHERE id = $1 {'AND removed_at IS NULL' if only_live else ''} FOR UPDATE",
        [row_id],
    )


async def insert(db: Db, photo_id: str, user_id: str, player_id: str | None, photo: bytes) -> None:
    await db.query(
        "INSERT INTO photos (id, user_id, player_id, content_type, bytes) VALUES ($1, $2, $3, 'image/jpeg', $4)",
        [photo_id, user_id, player_id, photo],
    )


async def set_avatar(db: Db, table: Literal["users", "players"], row_id: str, url: str | None) -> None:
    await db.query(f"UPDATE {table} SET avatar_url = $2 WHERE id = $1", [row_id, url])


async def delete(db: Db, photo_id: str, user_id: str) -> None:
    await db.query("DELETE FROM photos WHERE id = $1 AND user_id = $2", [photo_id, user_id])


async def by_id(db: Db, photo_id: str, url: str, provider_id: str | None) -> dict[str, Any] | None:
    return await maybe_one(
        db,
        """SELECT ph.bytes, ph.content_type AS "contentType", ph.user_id AS owner, ph.player_id AS "playerId", p.guardian_user_id AS guardian,
       (p.removed_at IS NOT NULL) AS removed, (p.avatar_url = $2) AS current,
       ($3::text IS NOT NULL AND EXISTS (SELECT 1 FROM clients c WHERE c.provider_id = $3 AND c.player_id = ph.player_id AND c.status = 'active')) AS coached
     FROM photos ph LEFT JOIN players p ON p.id = ph.player_id WHERE ph.id = $1""",
        [photo_id, url, provider_id],
    )
