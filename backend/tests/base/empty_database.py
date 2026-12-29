import os
import uuid
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from psycopg import AsyncConnection

MIGRATIONS = Path(__file__).resolve().parents[3] / "db" / "migrations"


@asynccontextmanager
async def empty_database() -> AsyncIterator[AsyncConnection]:
    server, name = os.environ["DATABASE_URL"], f"vamo_mig_{uuid.uuid4().hex[:12]}"
    async with await AsyncConnection.connect(server, autocommit=True) as admin:
        await admin.execute(f"CREATE DATABASE {name}".encode())
        try:
            async with await AsyncConnection.connect(urlunsplit(urlsplit(server)._replace(path=f"/{name}")), autocommit=True) as conn:
                yield conn
        finally:
            await admin.execute(f"DROP DATABASE {name} WITH (FORCE)".encode())


def migration_names() -> list[str]:
    return sorted(path.name for path in MIGRATIONS.glob("*.sql"))


async def run_migrations(conn: AsyncConnection, names: Sequence[str]) -> None:
    await conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY)")
    for name in names:
        await conn.execute((MIGRATIONS / name).read_text().encode())
        await conn.execute("INSERT INTO schema_migrations(version) VALUES (%s)", [name])
