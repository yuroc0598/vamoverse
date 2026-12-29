import httpx

from app.core import db as _db
from app.domains.todo.service.card_parts import payer_photo_of
from app.domains.todo.service.todo_thread import pinned_of


async def test_pinned_previews_newest_open_over_newer_done(api: httpx.AsyncClient) -> None:
    def open_item(id: str, at: str) -> dict:
        return {
            "id": id,
            "kind": "invite",
            "title": f"Title {id}",
            "context": "",
            "detail": "",
            "at": at,
            "state": "open",
            "outcome": None,
            "completedAt": None,
            "pending": None,
            "manual": False,
            "path": f"/b/{id}",
            "actions": [],
        }

    def done_item(id: str, completed_at: str) -> dict:
        return {
            "id": id,
            "kind": "payment",
            "title": f"Title {id}",
            "context": "",
            "detail": "",
            "at": "2026-11-01T00:00:00.000Z",
            "state": "done",
            "outcome": "Paid",
            "completedAt": completed_at,
            "pending": None,
            "manual": False,
            "path": "",
            "actions": [],
        }

    pinned = pinned_of([open_item("invite", "2026-12-01T18:00:00.000Z")], [done_item("pay", "2026-12-02T18:00:00.000Z")])
    assert pinned["count"] == 1
    assert pinned["preview"] == "Title invite"
    fallback = pinned_of([], [done_item("pay", "2026-12-02T18:00:00.000Z")])
    assert fallback["count"] == 0
    assert "Paid" in fallback["preview"]


async def test_payer_photo_needs_one_payer_one_photo(api: httpx.AsyncClient) -> None:
    art = {"b1": {"payerId": "u1", "photo": "pho"}, "b2": {"payerId": "u1", "photo": "pho"}, "b3": {"payerId": "u2", "photo": "pho"}}
    assert payer_photo_of(art, []) is None
    assert payer_photo_of(art, [None]) is None
    assert payer_photo_of(art, ["b9"]) is None
    assert payer_photo_of(art, ["b1", "b2"]) == "pho"
    assert payer_photo_of(art, ["b1", "b3"]) is None
    assert payer_photo_of({"b1": {"payerId": "u1", "photo": "a"}, "b2": {"payerId": "u1", "photo": "b"}}, ["b1", "b2"]) is None


async def test_done_history_table_shape(api: httpx.AsyncClient) -> None:
    columns = await _db.db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'todo_done' ORDER BY ordinal_position")
    assert [c["column_name"] for c in columns] == [
        "user_id",
        "item_id",
        "kind",
        "title",
        "context",
        "detail",
        "path",
        "at",
        "outcome",
        "command",
        "completed_at",
    ]
    keys = await _db.db.query(
        "SELECT a.attname AS column FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) "
        "WHERE i.indrelid = 'todo_done'::regclass AND i.indisprimary ORDER BY a.attname"
    )
    assert [k["column"] for k in keys] == ["item_id", "user_id"]
    indexes = await _db.db.query("SELECT indexname FROM pg_indexes WHERE tablename = 'todo_done' ORDER BY indexname")
    assert [i["indexname"] for i in indexes] == ["todo_done_pkey", "todo_done_recent_idx"]
    [rls] = await _db.db.query("SELECT relrowsecurity FROM pg_class WHERE relname = 'todo_done'")
    assert rls["relrowsecurity"] is True
    foreign = await _db.db.query("SELECT confdeltype FROM pg_constraint WHERE conrelid = 'todo_done'::regclass AND contype = 'f'")
    assert [f["confdeltype"] for f in foreign] == ["c"]
    [count] = await _db.db.query("SELECT count(*)::int AS n FROM todo_done")
    assert count["n"] == 0
