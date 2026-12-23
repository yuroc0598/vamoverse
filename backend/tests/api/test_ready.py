import httpx

from app.core import db
from app.migrate import MIGRATIONS, NEWEST, read_files


def test_ready_means_the_newest_database_change() -> None:
    assert list(read_files(MIGRATIONS))[-1] == NEWEST


async def test_the_server_is_ready_only_after_the_newest_database_change(api: httpx.AsyncClient) -> None:
    assert (await api.get("/api/ready")).json() == {"ready": True, "throughWebsite": False}
    [applied] = await db.db.query("DELETE FROM schema_migrations WHERE version = $1 RETURNING applied_at", [NEWEST])
    try:
        told = await api.get("/api/ready")
        assert (told.status_code, told.json()) == (503, {"ready": False, "missing": NEWEST})
        assert (await api.get("/api/health")).json() == {"ok": True}
    finally:
        await db.db.query("INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)", [NEWEST, applied["applied_at"]])


async def test_the_server_is_not_ready_without_the_table_for_repeated_calls(api: httpx.AsyncClient) -> None:
    await db.db.query("ALTER TABLE api_requests RENAME TO api_requests_away")
    try:
        assert (await api.get("/api/ready")).status_code == 503
    finally:
        await db.db.query("ALTER TABLE api_requests_away RENAME TO api_requests")
