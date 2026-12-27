import asyncio
from functools import cache
from pathlib import Path

from psycopg_pool import PoolTimeout

from app.core import db
from app.core.log import logger

MIGRATIONS = Path(__file__).parents[2] / "db" / "migrations"
TABLE = "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"


def read_files(folder: Path) -> dict[str, str]:
    return {path.name: path.read_text() for path in sorted(folder.glob("*.sql"))}


@cache
def needed(folder: Path) -> tuple[str, ...]:
    return tuple(path.name for path in sorted(folder.glob("*.sql")))


async def first_missing() -> str | None:
    names = needed(MIGRATIONS)
    if not names:
        return "db/migrations"
    [has] = await db.db.query("SELECT to_regclass('schema_migrations') IS NOT NULL AS migrated, to_regclass('api_requests') IS NOT NULL AS answers")
    applied = {row["version"] for row in await db.db.query("SELECT version FROM schema_migrations")} if has["migrated"] else set()
    missing = next((name for name in names if name not in applied), None)
    if missing is None and not has["answers"]:
        return "api_requests"
    return missing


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
