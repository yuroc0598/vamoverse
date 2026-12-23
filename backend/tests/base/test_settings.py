from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import certifi
import pytest

from app.core import db, settings

PLAIN = "postgresql://someone@db.example:5432/vamo?application_name=api"


def _wanted(dsn: str) -> dict[str, list[str]]:
    return parse_qs(urlsplit(db.conninfo(dsn)).query)


async def test_one_connection_is_enough_to_start(monkeypatch: pytest.MonkeyPatch, database: db.Db) -> None:
    monkeypatch.setenv("PG_POOL_MAX", "1")
    assert settings.pool_size() == 1
    pool = db.PooledDatabase(settings.raw("DATABASE_URL") or "", settings.pool_size())
    await pool.open()
    assert await pool.query("SELECT 1 AS one") == [{"one": 1}]
    await pool.close()


def test_a_local_database_needs_no_certificate(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PGSSL", raising=False)
    assert db.conninfo(PLAIN) == PLAIN


@pytest.mark.parametrize("dsn", [PLAIN, f"{PLAIN}&sslmode=require", f"{PLAIN}&sslmode=verify-ca"])
def test_a_secure_database_is_checked_in_full(monkeypatch: pytest.MonkeyPatch, dsn: str) -> None:
    monkeypatch.setenv("PGSSL", "require" if dsn == PLAIN else "")
    monkeypatch.delenv("PGSSL_CA", raising=False)
    wanted = _wanted(dsn)
    assert (wanted["sslmode"], wanted["sslrootcert"], wanted["application_name"]) == (["verify-full"], [certifi.where()], ["api"])


def test_a_certificate_of_our_own_is_used(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PGSSL", "require")
    monkeypatch.setenv("PGSSL_CA", "-----BEGIN CERTIFICATE-----\nours\n")
    assert Path(_wanted(PLAIN)["sslrootcert"][0]).read_text() == "-----BEGIN CERTIFICATE-----\nours\n"


@pytest.mark.parametrize(("given", "production"), [(None, True), ("", True), ("production", True), ("staging", True), ("development", False), ("test", False)])
def test_a_server_that_was_told_nothing_is_in_production(given: str | None, production: bool) -> None:
    settings.override({"NODE_ENV": given})
    assert (settings.is_production(), settings.dev_tools_enabled(), settings.dev_codes()) == (production, not production, not production)
