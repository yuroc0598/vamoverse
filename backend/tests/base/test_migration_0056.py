import pytest
from psycopg import AsyncConnection, errors

from app.core import db
from tests.base.empty_database import empty_database, migration_names, run_migrations

GROUP_TABLES = ["chat_group_announcements", "chat_group_details", "chat_group_pins"]
PENDING = ["0056_group_details.sql", "0059_chat_notify_tiers.sql", "0063_chat_message_mentions.sql", "0071_group_details_display.sql"]


async def _shape(conn: AsyncConnection) -> list[tuple]:
    rows = await conn.execute(
        "SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns"
        " WHERE table_name = ANY(%s) ORDER BY table_name, ordinal_position",
        [GROUP_TABLES],
    )
    return [tuple(r) async for r in rows]


async def test_migrations_0056_and_0059_apply_together_to_the_fresh_shape(database: db.Db) -> None:
    files = migration_names()
    assert "0056_group_details.sql" in files
    assert "0061_calendar_availability.sql" in files
    assert [f for f in files if f.startswith("0056_")] == ["0056_group_details.sql"]
    assert files.index("0056_group_details.sql") < files.index("0057_camp_per_day.sql")
    async with empty_database() as fresh, empty_database() as upgraded:
        await run_migrations(fresh, files)
        assert await _shape(fresh) != []
        triggers = await fresh.execute("SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'chat_group_%' ORDER BY 1")
        assert [r[0] async for r in triggers] == [
            "chat_group_announcements_immutable",
            "chat_group_announcements_source",
            "chat_group_pins_immutable",
            "chat_group_pins_source",
        ]
        rls = await fresh.execute("SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY(%s) ORDER BY 1", [GROUP_TABLES])
        assert all(r[1] for r in [tuple(r) async for r in rls])
        await run_migrations(upgraded, [f for f in files if f not in PENDING])
        assert await _shape(upgraded) == []
        members = await upgraded.execute(
            "SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns"
            " WHERE table_name = 'conversation_members' AND column_name IN ('notify_tier', 'mute_until') ORDER BY column_name"
        )
        assert [tuple(r) async for r in members] == []
        providers = await upgraded.execute("SELECT 1 FROM information_schema.columns WHERE table_name = 'providers' AND column_name = 'availability_revision'")
        assert [tuple(r) async for r in providers] != []
        await run_migrations(upgraded, PENDING)
        assert await _shape(upgraded) == await _shape(fresh)
        mentions = await upgraded.execute(
            "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'chat_message_mentions' ORDER BY ordinal_position"
        )
        mention_rows = [tuple(r) async for r in mentions]
        assert len(mention_rows) > 0
        fresh_mentions = await fresh.execute(
            "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'chat_message_mentions' ORDER BY ordinal_position"
        )
        assert mention_rows == [tuple(r) async for r in fresh_mentions]
        members = await upgraded.execute(
            "SELECT column_name FROM information_schema.columns"
            " WHERE table_name = 'conversation_members' AND column_name IN ('notify_tier', 'mute_until') ORDER BY column_name"
        )
        assert [r[0] async for r in members] == ["mute_until", "notify_tier"]
        with pytest.raises(errors.CheckViolation):
            await upgraded.execute("INSERT INTO conversation_members (conversation_id, user_id, notify_tier) VALUES ('x', 'y', 'bogus')")


async def test_upgrade_without_0056_and_0071_ends_with_the_fresh_shape_and_no_rows(database: db.Db) -> None:
    files = migration_names()
    async with empty_database() as fresh, empty_database() as upgraded:
        await run_migrations(fresh, files)
        await run_migrations(upgraded, [f for f in files if f not in ("0056_group_details.sql", "0071_group_details_display.sql")])
        assert await _shape(upgraded) == []
        providers = await upgraded.execute("SELECT 1 FROM information_schema.columns WHERE table_name = 'providers' AND column_name = 'availability_revision'")
        assert [tuple(r) async for r in providers] != []
        await run_migrations(upgraded, ["0056_group_details.sql", "0071_group_details_display.sql"])
        assert await _shape(upgraded) == await _shape(fresh)
        counts = await upgraded.execute(
            "SELECT (SELECT count(*) FROM chat_group_pins) + (SELECT count(*) FROM chat_group_announcements) + (SELECT count(*) FROM chat_group_details) AS n"
        )
        assert (await counts.fetchone())[0] == 0
