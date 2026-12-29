import httpx

from app.core import db as _db


async def test_provider_feed_table_has_rls_with_no_end_user_policy(api: httpx.AsyncClient) -> None:
    del api
    tables = await _db.db.query("SELECT relname AS name, relrowsecurity AS rls FROM pg_class WHERE relname IN ('calendar_provider_feeds', 'calendar_feeds')")
    assert {r["name"]: r["rls"] for r in tables} == {"calendar_provider_feeds": True, "calendar_feeds": True}
    policies = await _db.db.query("SELECT count(*)::int AS n FROM pg_policies")
    assert policies[0]["n"] == 0
