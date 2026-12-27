from __future__ import annotations

from app.core import db
from app.domains.calendar.service.coach_week import calendar_days
from tests import world


async def _change(database: db.Db, teacher: dict, parent: dict, noah: dict, session_id: str | None, day_id: str | None, kind: str) -> str:
    [row] = await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ($1, $2, 'coach', $3, $4, now() + interval '1 day') RETURNING id",
        [f"chg_{session_id or day_id}", kind, teacher["userId"], teacher["providerId"]],
    )
    await database.query(
        "INSERT INTO move_dates (id, change_id, session_id, day_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ($1, $2, $3, $4, '{time}', now() + interval '2 days', now() + interval '2 days 1 hour',"
        " now() + interval '9 days', now() + interval '9 days 1 hour')",
        [f"mdt_{session_id or day_id}", row["id"], session_id, day_id],
    )
    await database.query("INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $3)", [row["id"], noah["id"], parent["userId"]])
    return row["id"]


def _find(days: list[dict], item_id: str) -> tuple[dict, dict]:
    for day in days:
        for item in day["items"]:
            if item["id"] == item_id:
                return day, item
    raise AssertionError(f"missing {item_id}")


async def _coach_family(database: db.Db) -> tuple[dict, dict, dict]:
    teacher = await world.coach("Alex Rivera")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah", 2016)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    return teacher, parent, noah


async def test_day_shows_waiting_private_move(database: db.Db) -> None:
    teacher, parent, noah = await _coach_family(database)
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    change_id = await _change(database, teacher, parent, noah, srow["id"], None, "one_on_one")
    seen = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(0), world.in_days(30))
    _, item = _find(seen["days"], f"session:{srow['id']}")
    assert item["pendingMove"]["changeId"] == change_id
    assert item["pendingMove"]["which"] == "current"
    _, twin = _find(seen["days"], f"session:{srow['id']}#new")
    assert twin["pendingMove"]["which"] == "new"
    assert twin["pendingMove"]["changeId"] == change_id


async def test_day_shows_waiting_class_move(database: db.Db) -> None:
    teacher, parent, noah = await _coach_family(database)
    group = await world.lesson(teacher, audience="all", capacity=8, title="Clinic eight")
    [grow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(parent, grow["id"], playerIds=[noah["id"]])
    change_id = await _change(database, teacher, parent, noah, grow["id"], None, "class")
    seen = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(0), world.in_days(30))
    _, item = _find(seen["days"], f"session:{grow['id']}")
    assert item["pendingMove"]["changeId"] == change_id
    _, twin = _find(seen["days"], f"session:{grow['id']}#new")
    assert twin["pendingMove"]["which"] == "new"


async def test_day_shows_waiting_camp_day_move(database: db.Db) -> None:
    teacher, parent, noah = await _coach_family(database)
    made = await world.camp(teacher)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date, id LIMIT 1", [made["event"]["id"]])
    change_id = await _change(database, teacher, parent, noah, None, day["id"], "class")
    seen = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(0), world.in_days(30))
    _, item = _find(seen["days"], f"eventday:{day['id']}")
    assert item["pendingMove"]["changeId"] == change_id
    _, twin = _find(seen["days"], f"eventday:{day['id']}#new")
    assert twin["pendingMove"]["which"] == "new"


async def test_day_shows_waiting_move_on_own_booking(database: db.Db) -> None:
    teacher, _, _ = await _coach_family(database)
    other = await world.coach("Sam Lee")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [other["providerId"]])
    group = await world.lesson(other, audience="all", capacity=8, title="Away clinic")
    [grow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    kid = await world.junior(teacher, "Mini Alex", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    await world.booked(teacher, grow["id"], playerIds=[kid["id"]])
    change_id = await _change(database, other, teacher, kid, grow["id"], None, "class")
    seen = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(0), world.in_days(30))
    [mine] = [i for day in seen["days"] for i in day["items"] if i["id"].startswith("booking:") and not i["id"].endswith("#new")]
    assert mine["pendingMove"]["changeId"] == change_id
    [twin] = [i for day in seen["days"] for i in day["items"] if i["id"] == f"{mine['id']}#new"]
    assert twin["pendingMove"]["which"] == "new"


async def _change_to(database: db.Db, teacher: dict, parent: dict, noah: dict, session_id: str, new_start: str) -> str:
    [row] = await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ($1, 'one_on_one', 'coach', $2, $3, now() + interval '1 day') RETURNING id",
        [f"chg2_{session_id}", teacher["userId"], teacher["providerId"]],
    )
    [old] = await database.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [session_id])
    await database.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ($1, $2, $3, '{time}', $4, $5, $6::timestamptz, ($6::timestamptz + interval '1 hour'))",
        [f"mdt2_{session_id}", row["id"], session_id, old["starts_at"], old["ends_at"], new_start],
    )
    await database.query("INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $3)", [row["id"], noah["id"], parent["userId"]])
    return row["id"]


async def test_day_loads_new_time_next_day(database: db.Db) -> None:
    teacher, parent, noah = await _coach_family(database)
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    [s] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [srow["id"]])
    new_start = (s["starts_at"] + __import__("datetime").timedelta(days=1)).isoformat()
    change_id = await _change_to(database, teacher, parent, noah, srow["id"], new_start)
    only_new = world.in_days(3)
    seen = await calendar_days(db.db, teacher["providerId"], teacher["userId"], only_new, only_new)
    ids = [item["id"] for day in seen["days"] for item in day["items"]]
    assert f"session:{srow['id']}#new" in ids, ids
    _, twin = _find(seen["days"], f"session:{srow['id']}#new")
    assert twin["pendingMove"]["changeId"] == change_id


async def test_week_loads_new_time_next_week(database: db.Db) -> None:
    teacher, parent, noah = await _coach_family(database)
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    [s] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [srow["id"]])
    new_start = (s["starts_at"] + __import__("datetime").timedelta(days=8)).isoformat()
    await _change_to(database, teacher, parent, noah, srow["id"], new_start)
    seen = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(7), world.in_days(13))
    ids = [item["id"] for day in seen["days"] for item in day["items"]]
    assert f"session:{srow['id']}#new" in ids, ids


async def test_family_list_loads_new_time_next_day(database: db.Db) -> None:
    from app.domains.calendar.service.list import calendar_list

    teacher, parent, noah = await _coach_family(database)
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    [b] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [srow["id"], noah["id"]])
    [s] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [srow["id"]])
    new_start = (s["starts_at"] + __import__("datetime").timedelta(days=1)).isoformat()
    await _change_to(database, teacher, parent, noah, srow["id"], new_start)
    only_new = world.in_days(3)
    seen = await calendar_list(db.db, {"userId": parent["userId"], "providerId": None}, from_=only_new, to=only_new)
    ids = [i["id"] for i in seen["items"]]
    assert f"booking:{b['id']}#new" in ids, ids


async def test_coach_list_keeps_single_twin(database: db.Db) -> None:
    from app.domains.calendar.service.list import calendar_list

    teacher, parent, noah = await _coach_family(database)
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    [s] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [srow["id"]])
    new_start = (s["starts_at"] + __import__("datetime").timedelta(days=1)).isoformat()
    await _change_to(database, teacher, parent, noah, srow["id"], new_start)
    seen = await calendar_list(db.db, {"userId": teacher["userId"], "providerId": teacher["providerId"]}, from_=world.in_days(0), to=world.in_days(30))
    twins = [i for i in seen["items"] if i["id"].endswith("#new")]
    assert len(twins) == 1, [i["id"] for i in seen["items"]]
    assert twins[0]["pendingMove"]["which"] == "new"
