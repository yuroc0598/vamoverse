from __future__ import annotations

from app.core import db
from app.domains.calendar.service.coach_week import calendar_days
from app.domains.calendar.service.list import calendar_list
from tests import world


async def _change(database: db.Db, teacher: dict, session_id: str | None, day_id: str | None, changes: str, tag: str) -> str:
    [row] = await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ($1, 'one_on_one', 'coach', $2, $3, now() + interval '1 day') RETURNING id",
        [f"chg_{tag}", teacher["userId"], teacher["providerId"]],
    )
    await database.query(
        "INSERT INTO move_dates (id, change_id, session_id, day_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        f" VALUES ($1, $2, $3, $4, '{changes}', now() + interval '2 days', now() + interval '2 days 1 hour',"
        " now() + interval '3 days', now() + interval '3 days 1 hour')",
        [f"mdt_{tag}", row["id"], session_id, day_id],
    )
    return row["id"]


def _counts(items: list[dict]) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for item in items:
        pm = item.get("pendingMove") or {}
        if pm.get("changeId"):
            out.setdefault(pm["changeId"], []).append(f"{item['id']}:{pm.get('which')}")
    return out


async def test_each_waiting_move_has_two_rows_in_every_read(database: db.Db) -> None:
    teacher = await world.coach("Alex Twins")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Twins")
    noah = await world.junior(parent, "Noah Twins", 2015)
    leo = await world.junior(parent, "Leo Twins", 2017)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    solo2 = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo two", startDate=world.in_days(5))
    [prow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo2["offering"]["id"]])
    group = await world.lesson(teacher, audience="all", capacity=8, title="Clinic eight")
    [grow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    camp = await world.camp(teacher, title="Winter Junior Camp", audience="all")
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date, id LIMIT 1", [camp["event"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    await world.booked(parent, prow["id"], playerIds=[leo["id"]])
    await world.booked(parent, grow["id"], playerIds=[noah["id"], leo["id"]])
    await world.registered(parent, camp, playerId=noah["id"])
    lesson = await _change(database, teacher, srow["id"], None, "{time}", "twsolo")
    klass = await _change(database, teacher, grow["id"], None, "{time}", "twclass")
    place = await _change(database, teacher, prow["id"], None, "{place}", "twplace")
    [sday] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date, id LIMIT 1 OFFSET 1", [camp["event"]["id"]])
    camp_day = await _change(database, teacher, None, sday["id"], "{time}", "twcamp")
    _ = (lesson, klass, place, camp_day, day)
    coach = await calendar_list(db.db, {"userId": teacher["userId"], "providerId": teacher["providerId"]}, from_=world.in_days(0), to=world.in_days(30))
    family = await calendar_list(db.db, {"userId": parent["userId"], "providerId": None}, from_=world.in_days(0), to=world.in_days(30))
    days = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(0), world.in_days(30))
    day_items = [item for day in days["days"] for item in day["items"]]
    for name, items in (("coach-list", coach["items"]), ("family-list", family["items"]), ("coach-days", day_items)):
        assert not [i["id"] for i in items if i["id"].endswith("#new#new")], name
        counts = _counts(items)
        for change in (lesson, klass, camp_day):
            groups: dict[str, list[str]] = {}
            for entry in counts.get(change, []):
                base, _, which = entry.rpartition(":")
                base = base[: -len("#new")] if base.endswith("#new") else base
                groups.setdefault(base, []).append(which)
            assert groups, (name, change)
            for base, whiches in groups.items():
                assert sorted(whiches) == ["current", "new"], (name, change, base, whiches)
        groups = {}
        for entry in counts.get(place, []):
            base, _, which = entry.rpartition(":")
            groups.setdefault(base, []).append(which)
        assert groups, (name, place)
        for base, whiches in groups.items():
            assert whiches == ["current"], (name, place, base, whiches)
