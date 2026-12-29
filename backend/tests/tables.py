from app.core import db

EMPTY_ALL = """SELECT 'SET LOCAL session_replication_role = replica; ' || string_agg(format('DELETE FROM %I;', tablename), ' ') AS sql
    FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'"""


async def empty_tables() -> None:
    [every] = await db.db.query(EMPTY_ALL)
    if every["sql"]:
        await db.db.query(f"DO $$ BEGIN {every['sql']} END $$")
