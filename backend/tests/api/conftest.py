import httpx
import pytest_asyncio

from app.core import db
from app.main import app
from tests.api.people import HERE
from tests.coverage import recorded


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url=HERE) as client:
        yield client
