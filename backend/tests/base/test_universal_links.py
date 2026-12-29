import httpx
import pytest_asyncio

from app.api.well_known import app_site_association, claimed_paths
from app.core import db, settings
from app.main import app
from tests.coverage import recorded


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


async def test_association_is_a_404_until_the_apple_team_id_is_configured(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.delenv("APPLE_TEAM_ID", raising=False)
    settings.override(None)
    response = await api.get("/.well-known/apple-app-site-association")
    assert response.status_code == 404


async def test_names_the_app_store_app_with_exclusions_before_claimed_paths(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("APPLE_TEAM_ID", "TEAM123456")
    settings.override(None)
    response = await api.get("/.well-known/apple-app-site-association")
    assert response.status_code == 200
    assert "application/json" in response.headers["content-type"]
    [details] = app_site_association("TEAM123456")["applinks"]["details"]
    assert details["appIDs"] == ["TEAM123456.com.vamoverse.app"]
    paths = [f"{'!' if c.get('exclude') else ''}{c['/']}" for c in details["components"]]
    for path in [
        "/s/*",
        "/b/*",
        "/p/*",
        "/sessions/*",
        "/messages/*",
        "/notifications",
        "/today",
        "/money",
        "/crew",
        "/schedule",
        "/settings",
        "/settings/payouts",
    ]:
        assert path in paths
    for path in ["/api/*", "/dev/*", "/admin", "/login", "/onboarding"]:
        assert f"!{path}" in paths
    assert "/" not in paths
    assert "/login" not in paths
    first_claim = next(i for i, p in enumerate(paths) if not p.startswith("!"))
    assert all(not p.startswith("!") for p in paths[first_claim:])
    assert all(not p.startswith("/auth") and not p.startswith("/api") for p in claimed_paths())
