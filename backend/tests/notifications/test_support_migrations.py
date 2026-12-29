import re
from pathlib import Path

from app.core import db

MIGRATIONS = Path(__file__).parents[3] / "db" / "migrations"
PREFS = "0079_notification_preferences.sql"
SUPPORT = "0080_support_messages.sql"
DATA_CHANGE = re.compile(r"^\s*(INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b", re.IGNORECASE | re.MULTILINE)


def test_migrations_schema_only() -> None:
    assert (MIGRATIONS / PREFS).exists()
    assert (MIGRATIONS / SUPPORT).exists()
    for name in (PREFS, SUPPORT):
        assert DATA_CHANGE.search((MIGRATIONS / name).read_text()) is None


async def test_preference_defaults_match_today(database: db.Db) -> None:
    await database.query("INSERT INTO users (id, email, display_name) VALUES ('usr_mig', 'mig@example.com', 'Mig')")
    try:
        await database.query("INSERT INTO notification_preferences (user_id) VALUES ('usr_mig')")
        [row] = await database.query(
            "SELECT messages, group_updates AS g, bookings, payments, invites, reminder_24h AS r24, reminder_2h AS r2,"
            " quiet_hours AS q, to_char(quiet_from, 'HH24:MI') AS f, to_char(quiet_to, 'HH24:MI') AS t FROM notification_preferences"
            " WHERE user_id = 'usr_mig'"
        )
        assert (row["messages"], row["g"], row["bookings"], row["payments"], row["invites"], row["r24"], row["r2"], row["q"], row["f"], row["t"]) == (
            True,
            True,
            True,
            True,
            True,
            True,
            True,
            False,
            "22:00",
            "07:00",
        )
    finally:
        await database.query("DELETE FROM users WHERE id = 'usr_mig'")


async def test_support_message_guards_and_cascade(database: db.Db) -> None:
    await database.query("INSERT INTO users (id, email, display_name) VALUES ('usr_mig', 'mig@example.com', 'Mig')")
    try:
        await database.query("INSERT INTO support_messages (id, user_id, body) VALUES ('spm_a', 'usr_mig', 'hello')")
        for bad in [
            "INSERT INTO support_messages (id, user_id, body) VALUES ('spm_b', 'usr_mig', '')",
            f"INSERT INTO support_messages (id, user_id, body) VALUES ('spm_c', 'usr_mig', '{'x' * 2001}')",
            "INSERT INTO support_messages (id, user_id, body, status) VALUES ('spm_d', 'usr_mig', 'hi', 'bogus')",
        ]:
            try:
                await database.query(bad)
            except Exception:
                pass
            else:
                raise AssertionError(f"accepted {bad[:60]}")
        await database.query("DELETE FROM users WHERE id = 'usr_mig'")
        [row] = await database.query("SELECT (SELECT count(*) FROM notification_preferences)::int AS p, (SELECT count(*) FROM support_messages)::int AS s")
        assert (row["p"], row["s"]) == (0, 0)
    finally:
        await database.query("DELETE FROM users WHERE id = 'usr_mig'")


async def test_preference_tables_have_row_security(database: db.Db) -> None:
    rows = await database.query(
        "SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('notification_preferences', 'support_messages') ORDER BY relname"
    )
    assert [(r["relname"], r["relrowsecurity"]) for r in rows]
    assert all(r["relrowsecurity"] for r in rows)
