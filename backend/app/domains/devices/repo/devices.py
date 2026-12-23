from app.core.db import Db, maybe_one
from app.domains.devices.types import Device


async def upsert(db: Db, id: str, user_id: str, token: str, environment: str, registration: str, session_id: str | None) -> str:
    rows = await db.query(
        """INSERT INTO devices (id, user_id, token, environment, registration, registration_session) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, environment = EXCLUDED.environment, last_seen_at = now(),
         registration = EXCLUDED.registration, registration_session = EXCLUDED.registration_session
       RETURNING registration""",
        [id, user_id, token, environment, registration, session_id],
    )
    return rows[0]["registration"]


async def live_session(db: Db, session_id: str, user_id: str) -> bool:
    return (
        await maybe_one(
            db,
            "SELECT 1 FROM auth_sessions WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND access_expires_at > now() FOR SHARE",
            [session_id, user_id],
        )
        is not None
    )


async def registration(db: Db, token: str, user_id: str, session_id: str) -> str | None:
    row = await maybe_one(db, "SELECT registration FROM devices WHERE token = $1 AND user_id = $2 AND registration_session = $3", [token, user_id, session_id])
    return row["registration"] if row else None


async def delete_for_user(db: Db, token: str, user_id: str) -> bool:
    return bool(await db.query("DELETE FROM devices WHERE token = $1 AND user_id = $2 RETURNING id", [token, user_id]))


async def for_user(db: Db, user_id: str) -> list[Device]:
    return await db.query("SELECT token, environment FROM devices WHERE user_id = $1 ORDER BY last_seen_at DESC", [user_id])


async def delete_token(db: Db, token: str) -> None:
    await db.query("DELETE FROM devices WHERE token = $1", [token])
