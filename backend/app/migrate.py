import asyncio
from pathlib import Path

from psycopg_pool import PoolTimeout

from app.core import db
from app.core.log import logger

MIGRATIONS = Path(__file__).parents[2] / "db" / "migrations"
NEWEST = "0168_api_requests.sql"
TABLE = "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"


def read_files(folder: Path) -> dict[str, str]:
    return {path.name: path.read_text() for path in sorted(folder.glob("*.sql"))}


async def is_ready() -> bool:
    [has] = await db.db.query("SELECT to_regclass('schema_migrations') IS NOT NULL AS migrated, to_regclass('api_requests') IS NOT NULL AS answers")
    if not has["migrated"] or not has["answers"]:
        return False
    await db.db.query("SELECT 1 FROM api_requests LIMIT 1")
    return bool(await db.db.query("SELECT 1 FROM schema_migrations WHERE version = $1", [NEWEST]))


async def migrate(files: dict[str, str]) -> list[str]:
    await db.db.query(TABLE)
    applied = {row["version"] for row in await db.db.query("SELECT version FROM schema_migrations")}
    pending = [name for name in files if name not in applied]
    for name in pending:
        async with db.tx() as t:
            await t.query(files[name])
            await t.query("INSERT INTO schema_migrations(version) VALUES ($1)", [name])
    return pending


async def main() -> None:
    try:
        async with db.opened(1):
            logger.info("db.migrated", {"applied": await migrate(read_files(MIGRATIONS))})
    except PoolTimeout:
        raise SystemExit("The database does not answer. Is it running? On your own computer you start it with: npm run db:dev") from None


if __name__ == "__main__":
    asyncio.run(main())
