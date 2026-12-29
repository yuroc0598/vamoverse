import os
import tempfile
import time
import uuid
from collections.abc import AsyncIterator, Iterator
from urllib.parse import urlsplit, urlunsplit

import pytest
import pytest_asyncio
from psycopg import AsyncConnection

os.environ["NODE_ENV"] = "test"
os.environ["TZ"] = "America/Los_Angeles"

from app.core import background, clock, db, settings
from app.core.activity import sink
from app.domains.connector.mcp.oauth import instance
from app.migrate import MIGRATIONS, migrate, read_files
from tests.tables import empty_tables

NEVER = {
    "in a camp for a price, nothing owed or paid": (
        "SELECT player_name AS who, price_cents AS cents FROM event_registrations WHERE status = 'confirmed' AND price_cents > 0 AND payment_status = 'none'"
    ),
    "in a camp without the waiver it asks for": (
        "SELECT r.player_name AS who, r.price_cents AS cents FROM event_registrations r WHERE r.status = 'confirmed' AND r.waiver_id IS NULL"
        " AND EXISTS (SELECT 1 FROM event_waivers w WHERE w.event_id = r.event_id AND w.created_at < r.created_at)"
    ),
    "in a lesson for a price, nothing owed or paid": (
        "SELECT player_name AS who, price_cents AS cents FROM bookings WHERE status IN ('confirmed', 'attended', 'no_show') AND price_cents > 0"
        " AND payment_status = 'none' AND package_purchase_id IS NULL"
    ),
}

time.tzset()


@pytest.fixture(autouse=True)
def _nothing_stays() -> Iterator[None]:
    yield
    settings.override(None)
    clock.pin(None)
    if sink._timer:
        sink._timer.cancel()
    sink._timer, sink._rows = None, []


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
        await admin.execute(f"ALTER DATABASE {name} SET synchronous_commit = off".encode())
        os.environ["DATABASE_URL"] = urlunsplit(urlsplit(server)._replace(path=f"/{name}"))
        async with db.opened(10):
            await migrate(read_files(MIGRATIONS))
            yield
        await admin.execute(f"DROP DATABASE {name} WITH (FORCE)".encode())


@pytest_asyncio.fixture
async def database(_migrated: None) -> AsyncIterator[db.Db]:
    await sink.settle_activity()
    await background.settle()
    await empty_tables()
    instance._limits.clear()
    yield db.db
    found = {state: await db.db.query(sql) for state, sql in NEVER.items()}
    assert not any(found.values()), {state: rows for state, rows in found.items() if rows}
