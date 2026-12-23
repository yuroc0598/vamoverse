import os
import tempfile
import uuid
from collections.abc import AsyncIterator, Iterator
from urllib.parse import urlsplit, urlunsplit

import pytest
import pytest_asyncio
from psycopg import AsyncConnection

os.environ["NODE_ENV"] = "test"

from app.commands.load import load_commands
from app.core import clock, db, settings
from app.migrate import MIGRATIONS, migrate, read_files

TABLES = "SELECT string_agg(format('%I', tablename), ', ') AS names FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'"


@pytest.fixture(autouse=True)
def _nothing_stays() -> Iterator[None]:
    yield
    settings.override(None)
    clock.pin(None)


def _server() -> str:
    given = os.environ.get("TEST_DATABASE_URL")
    if given:
        return given
    import pgserver

    return pgserver.get_server(tempfile.mkdtemp(prefix="vamo-pg-")).get_uri()


@pytest_asyncio.fixture(scope="session")
async def _migrated() -> AsyncIterator[None]:
    server, name = _server(), f"vamo_test_{uuid.uuid4().hex[:12]}"
    async with await AsyncConnection.connect(server, autocommit=True) as admin:
        await admin.execute(f"CREATE DATABASE {name}".encode())
        os.environ["DATABASE_URL"] = urlunsplit(urlsplit(server)._replace(path=f"/{name}"))
        async with db.opened(10):
            await migrate(read_files(MIGRATIONS))
            load_commands()
            yield
        await admin.execute(f"DROP DATABASE {name} WITH (FORCE)".encode())


@pytest_asyncio.fixture
async def database(_migrated: None) -> db.Db:
    [tables] = await db.db.query(TABLES)
    await db.db.query(f"TRUNCATE {tables['names']} CASCADE")
    return db.db
