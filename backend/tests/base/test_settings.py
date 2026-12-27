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


LOCAL = "postgres://postgres@127.0.0.1:5433/postgres"
REMOTE = "postgresql://someone@db.example:5432/vamo"


@pytest.mark.parametrize(
    ("node_env", "url", "dev_port", "pool", "want"),
    [
        ("production", LOCAL, None, None, 5),
        ("production", REMOTE, None, None, 5),
        ("development", REMOTE, None, None, 5),
        ("test", REMOTE, None, None, 5),
        ("development", LOCAL, None, None, 1),
        ("test", LOCAL, None, None, 1),
        ("development", "postgres://postgres@localhost:5433/postgres", None, None, 1),
        ("development", "postgres://postgres@127.0.0.1:5444/postgres", "5444", None, 1),
        ("development", LOCAL, "5444", None, 5),
        ("production", LOCAL, None, "7", 7),
        ("development", REMOTE, None, "7", 7),
        ("development", None, None, None, 5),
        ("production", None, None, None, 5),
    ],
)
def test_pool_size_on_the_local_development_database(
    monkeypatch: pytest.MonkeyPatch, node_env: str, url: str | None, dev_port: str | None, pool: str | None, want: int
) -> None:
    monkeypatch.setenv("NODE_ENV", node_env)
    for name, value in (("DATABASE_URL", url), ("DEV_DB_PORT", dev_port), ("PG_POOL_MAX", pool)):
        monkeypatch.setenv(name, value) if value is not None else monkeypatch.delenv(name, raising=False)
    assert settings.pool_size() == want


def test_pool_size_without_a_told_environment_is_five_on_loopback(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("NODE_ENV", raising=False)
    monkeypatch.setenv("DATABASE_URL", LOCAL)
    monkeypatch.delenv("PG_POOL_MAX", raising=False)
    assert settings.pool_size() == 5
