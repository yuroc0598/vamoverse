import pytest
from psycopg import errors

from app.core import db
from tests.base.empty_database import empty_database, migration_names, run_migrations

MIGRATION = "0074_message_reports_group_target.sql"


async def test_migration_0074_keeps_user_reports_and_guards_group_shape(database: db.Db) -> None:
    files = migration_names()
    assert MIGRATION in files
    pre = [f for f in files if f < MIGRATION]
    post = [f for f in files if f >= MIGRATION]
    async with empty_database() as conn:
        await run_migrations(conn, pre)
        await conn.execute(
            b"INSERT INTO users (id, email, display_name) VALUES ('usr_a', 'a@example.com', 'A'),"
            b" ('usr_b', 'b@example.com', 'B'), ('usr_c', 'c@example.com', 'C')"
        )
        await conn.execute(b"INSERT INTO providers (id, user_id, slug, offers_coaching) VALUES ('pro_old', 'usr_a', 'old-coach', true)")
        await conn.execute(b"INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ('cnv_old', 'pro_old', 'direct', 'usr_b', 'Chat')")
        await conn.execute(
            b"INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason)"
            b" VALUES ('rpt_old', 'pro_old', 'cnv_old', 'usr_a', 'usr_b', 'spam')"
        )
        await run_migrations(conn, post)
        kept = await conn.execute("SELECT target_type, reported_user_id, reason FROM message_reports WHERE id = 'rpt_old'")
        assert [tuple(r) async for r in kept] == [("user", "usr_b", "spam")]
        await conn.execute(
            b"INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, target_type, reason)"
            b" VALUES ('rpt_g', 'pro_old', 'cnv_old', 'usr_c', 'group_conversation', 'other')"
        )
        bad = [
            b"INSERT INTO message_reports (id, reporter_user_id, target_type, reason) VALUES ('rpt_x', 'usr_a', 'user', 'spam')",
            b"INSERT INTO message_reports (id, reporter_user_id, reported_user_id, target_type, reason)"
            b" VALUES ('rpt_y', 'usr_a', 'usr_b', 'group_conversation', 'spam')",
            b"INSERT INTO message_reports (id, reporter_user_id, target_type, reason) VALUES ('rpt_z', 'usr_a', 'group_conversation', 'Pushy')",
            b"INSERT INTO message_reports (id, conversation_id, reporter_user_id, target_type, reason)"
            b" VALUES ('rpt_dup', 'cnv_old', 'usr_c', 'group_conversation', 'spam')",
        ]
        for sql in bad:
            with pytest.raises((errors.CheckViolation, errors.UniqueViolation)):
                await conn.execute(sql)
