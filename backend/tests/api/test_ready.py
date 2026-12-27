from pathlib import Path

import httpx
import pytest

from app import migrate
from app.core import db

NAMES = migrate.needed(migrate.MIGRATIONS)


@pytest.mark.parametrize("name", [NAMES[0], NAMES[len(NAMES) // 2], NAMES[-1]])
async def test_the_server_is_ready_only_after_every_database_change(api: httpx.AsyncClient, name: str) -> None:
    assert (await api.get("/api/ready")).json() == {"ready": True, "throughWebsite": False}
    [applied] = await db.db.query("DELETE FROM schema_migrations WHERE version = $1 RETURNING applied_at", [name])
    try:
        told = await api.get("/api/ready")
        assert (told.status_code, told.json()) == (503, {"ready": False, "missing": name})
        assert (await api.get("/api/health")).json() == {"ok": True}
    finally:
        await db.db.query("INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)", [name, applied["applied_at"]])


async def test_the_server_is_not_ready_without_the_table_for_repeated_calls(api: httpx.AsyncClient) -> None:
    await db.db.query("ALTER TABLE api_requests RENAME TO api_requests_away")
    try:
        told = await api.get("/api/ready")
        assert (told.status_code, told.json()) == (503, {"ready": False, "missing": "api_requests"})
    finally:
        await db.db.query("ALTER TABLE api_requests_away RENAME TO api_requests")


async def test_the_server_is_not_ready_without_its_list_of_database_changes(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(migrate, "MIGRATIONS", tmp_path)
    told = await api.get("/api/ready")
    assert (told.status_code, told.json()) == (503, {"ready": False, "missing": "db/migrations"})


async def test_a_lower_number_that_arrives_later_still_runs(api: httpx.AsyncClient) -> None:
    late, early = "9002_late.sql", "9001_early.sql"
    try:
        assert await migrate.migrate({late: "CREATE TABLE ready_late (id integer)"}) == [late]
        both = {early: "CREATE TABLE ready_early (id integer)", late: "SELECT 1 / 0"}
        assert await migrate.migrate(both) == [early]
        assert await migrate.migrate(both) == []
    finally:
        await db.db.query("DROP TABLE IF EXISTS ready_late, ready_early")
        await db.db.query("DELETE FROM schema_migrations WHERE version = ANY($1)", [[late, early]])
