from app.core.db import Db, maybe_one
from app.core.errors import fail

FRESH = "rate_limits.window_start <= now() - make_interval(secs => $2)"
SET = f"""
  count = CASE WHEN {FRESH} THEN 1 ELSE rate_limits.count + 1 END,
  window_start = CASE WHEN {FRESH} THEN now() ELSE rate_limits.window_start END"""
BUMP = f"INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 1) ON CONFLICT (key) DO UPDATE SET {SET} RETURNING count"
TRY = f"""INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 1)
ON CONFLICT (key) DO UPDATE SET {SET} WHERE {FRESH} OR rate_limits.count < $3 RETURNING count"""


async def bump(db: Db, key: str, window_seconds: int) -> int:
    return (await db.query(BUMP, [key, window_seconds]))[0]["count"]


async def consume(db: Db, key: str, limit: int, window_seconds: int) -> bool:
    return await bump(db, key, window_seconds) <= limit


async def try_consume(db: Db, key: str, limit: int, window_seconds: int) -> bool:
    return bool(await db.query(TRY, [key, window_seconds, limit]))


async def is_limited(db: Db, key: str, limit: int, window_seconds: int) -> bool:
    row = await maybe_one(db, "SELECT count FROM rate_limits WHERE key = $1 AND window_start > now() - make_interval(secs => $2)", [key, window_seconds])
    return (row["count"] if row else 0) >= limit


async def clear_limit(db: Db, key: str) -> None:
    await db.query("DELETE FROM rate_limits WHERE key = $1", [key])


async def enforce_rate_limit(db: Db, key: str, limit: int, window_seconds: int) -> None:
    if not await consume(db, key, limit, window_seconds):
        raise fail.rate_limited()


async def prune_rate_limits(db: Db) -> None:
    await db.query("DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'")
