from app.core import db


async def test_row_level_security_is_on_for_every_public_table(database: db.Db) -> None:
    open_tables = await db.db.query(
        "SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace"
        " WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity ORDER BY 1"
    )
    assert [t["name"] for t in open_tables] == []
