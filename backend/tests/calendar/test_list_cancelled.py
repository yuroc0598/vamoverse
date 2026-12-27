from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.calendar.service.coach_week import calendar_days
from app.domains.calendar.service.list import calendar_list
from tests import world


async def _cancelled_private_world(database: db.Db) -> tuple[Any, str, str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    player = await world.player("Maya Chen")
    private = await world.lesson(teacher, kind="private", capacity=1, title="Solo hour", startDate=world.in_days(2))
    [prow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [private["offering"]["id"]])
    empty = await world.lesson(teacher, kind="private", capacity=1, title="Open hour", startDate=world.in_days(3))
    [erow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [empty["offering"]["id"]])
    await world.booked(player, prow["id"])
    await db.db.query("UPDATE bookings SET status = 'cancelled', cancel_reason_key = 'sick' WHERE session_id = $1", [prow["id"]])
    return teacher, prow["id"], erow["id"]


async def test_cancelled_private_stays_in_the_coach_list_but_never_booked_stays_out(database: db.Db) -> None:
    teacher, kept_id, open_id = await _cancelled_private_world(database)
    seen = await calendar_list(db.db, teacher, from_=world.in_days(0), to=world.in_days(30))
    rows = {i["id"]: i for i in seen["items"] if i["id"].startswith("session:")}
    assert f"session:{kept_id}" in rows
    assert f"session:{open_id}" not in rows
    kept = rows[f"session:{kept_id}"]
    assert kept["who"] == "Maya cancelled"
    assert kept["status"] == {"key": "cancelled", "label": "Cancelled"}
    assert kept["cancelReason"] == {"key": "sick", "label": "Sick"}
    assert kept["path"] == f"/sessions/{kept_id}"


async def test_late_cancelled_hitting_lists_as_cancelled_late(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    player = await world.player("Maya Chen")
    hitting = await world.lesson(teacher, kind="hitting", capacity=1, title="Hit around", startDate=world.in_days(2))
    [hrow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [hitting["offering"]["id"]])
    await world.booked(player, hrow["id"])
    await db.db.query("UPDATE bookings SET status = 'late_cancelled', cancel_reason_key = 'work_school' WHERE session_id = $1", [hrow["id"]])
    seen = await calendar_list(db.db, teacher, from_=world.in_days(0), to=world.in_days(30))
    rows = {i["id"]: i for i in seen["items"] if i["id"].startswith("session:")}
    late = rows[f"session:{hrow['id']}"]
    assert late["who"] == "Maya cancelled late"
    assert late["status"] == {"key": "late_cancelled", "label": "Cancelled late"}
    assert late["cancelReason"] == {"key": "work_school", "label": "Work or school"}


async def test_rebooking_replaces_the_crossed_out_lesson(database: db.Db) -> None:
    teacher, kept_id, _ = await _cancelled_private_world(database)
    player = await world.player("June Park")
    await world.booked(player, kept_id)
    seen = await calendar_list(db.db, teacher, from_=world.in_days(0), to=world.in_days(30))
    rows = {i["id"]: i for i in seen["items"] if i["id"].startswith("session:")}
    assert rows[f"session:{kept_id}"]["who"] == "June Park"
    assert rows[f"session:{kept_id}"]["status"] is None


async def test_cancelled_private_stays_free_in_the_day_view(database: db.Db) -> None:
    teacher, kept_id, _ = await _cancelled_private_world(database)
    assert teacher["providerId"] is not None
    days = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(0), world.in_days(30))
    items = [i for d in days["days"] for i in d["items"] if i["id"] == f"session:{kept_id}"]
    assert len(items) == 1
    assert items[0]["who"] == "No one booked yet"
    assert items[0]["statusLabel"] is None


async def test_taken_back_declined_and_expired_invites_stay_out_of_the_coach_list(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    player = await world.player("Maya Chen")
    ends = [("cancelled", True), ("declined", False), ("expired", False)]
    session_ids = []
    for n, (status, withdrawn) in enumerate(ends):
        lesson = await world.lesson(teacher, kind="private", capacity=1, title=f"Invite {n}", startDate=world.in_days(2 + n))
        [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
        await world.booked(player, row["id"])
        await db.db.query("UPDATE bookings SET status = $2, invite_withdrawn = $3 WHERE session_id = $1", [row["id"], status, withdrawn])
        session_ids.append(row["id"])
    seen = await calendar_list(db.db, teacher, from_=world.in_days(0), to=world.in_days(30))
    rows = {i["id"] for i in seen["items"] if i["id"].startswith("session:")}
    assert all(f"session:{sid}" not in rows for sid in session_ids)


async def test_cancelled_bookings_stay_listed_with_their_reason(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    gone = await world.lesson(teacher, audience="all", capacity=8, title="Gone clinic", startDate=world.in_days(2))
    [grow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [gone["offering"]["id"]])
    late = await world.lesson(teacher, audience="all", capacity=8, title="Late clinic", startDate=world.in_days(3))
    [lrow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [late["offering"]["id"]])
    off = await world.lesson(teacher, audience="all", capacity=8, title="Off clinic", startDate=world.in_days(4))
    [orow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [off["offering"]["id"]])
    noah = await world.junior(parent, "Noah", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    await world.booked(parent, grow["id"], playerIds=[noah["id"]])
    await world.booked(parent, lrow["id"], playerIds=[noah["id"]])
    await world.booked(parent, orow["id"], playerIds=[noah["id"]])
    await db.db.query("UPDATE bookings SET status = 'cancelled', cancel_reason_key = 'sick' WHERE session_id = $1", [grow["id"]])
    await db.db.query("UPDATE bookings SET status = 'late_cancelled', cancel_reason_key = 'work_school' WHERE session_id = $1", [lrow["id"]])
    await db.db.query("UPDATE sessions SET status = 'cancelled', cancel_reason_key = 'weather' WHERE id = $1", [orow["id"]])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    by_title = {i["title"]: i for i in seen["items"] if i["id"].startswith("booking:")}
    assert by_title["Gone clinic"]["status"] == {"key": "cancelled", "label": "Cancelled"}
    assert by_title["Gone clinic"]["cancelReason"] == {"key": "sick", "label": "Sick"}
    assert by_title["Late clinic"]["status"] == {"key": "cancelled", "label": "Cancelled"}
    assert by_title["Late clinic"]["cancelReason"] == {"key": "work_school", "label": "Work or school"}
    assert by_title["Off clinic"]["status"] == {"key": "cancelled", "label": "Cancelled"}
    assert by_title["Off clinic"]["cancelReason"] == {"key": "weather", "label": "Weather"}
    assert all(i["clash"] is None for i in by_title.values())


async def test_cancelled_camp_days_stay_listed_and_withdrawals_stay_out(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    camp = await world.camp(teacher, title="Summer Camp")
    event_id = camp["event"]["id"]
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) >= 2
    await world.registered(parent, camp)
    [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY created_at, id LIMIT 1", [event_id])
    await db.db.query("UPDATE event_days SET status = 'cancelled', cancel_reason = 'Sick' WHERE id = $1", [days[0]["id"]])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    items = [i for i in seen["items"] if i["id"].startswith("signup:")]
    assert items[0]["status"] == {"key": "cancelled", "label": "Cancelled"}
    assert items[0]["cancelReason"] == {"key": "sick", "label": "Sick"}
    assert items[1].get("status") != {"key": "cancelled", "label": "Cancelled"}
    await db.db.query("UPDATE event_registrations SET status = 'cancelled' WHERE id = $1", [reg["id"]])
    dropped = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    left = [i for i in dropped["items"] if i["id"].startswith("signup:")]
    assert left and all(i["status"] == {"key": "cancelled", "label": "Cancelled"} for i in left)
    assert left[1]["cancelReason"] is None
    await db.db.query("UPDATE event_days SET status = 'cancelled', cancel_reason = 'Sick — fever' WHERE id = $1", [days[1]["id"]])
    noted = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    flagged = [i for i in noted["items"] if i["id"].startswith("signup:")]
    assert flagged[1]["cancelReason"] == {"key": "other", "label": "Sick — fever"}
    await db.db.query("UPDATE event_registrations SET status = 'withdrawn' WHERE id = $1", [reg["id"]])
    out = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    assert not [i for i in out["items"] if i["id"].startswith("signup:")]


async def _cancelled_setup(database: db.Db) -> tuple[Any, Any, Any, Any, Any]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2018)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    return teacher, parent, noah, leo


async def test_rebooked_session_and_day_hide_the_cancelled_row(database: db.Db) -> None:
    teacher, parent, noah, _ = await _cancelled_setup(database)
    clinic = await world.lesson(teacher, audience="all", capacity=8, title="Rebook clinic", startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [clinic["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    await db.db.query("UPDATE bookings SET status = 'cancelled', cancel_reason_key = 'sick' WHERE session_id = $1", [srow["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    camp = await world.camp(teacher, title="Rebook Camp", audience="all")
    await world.registered(parent, camp, playerId=noah["id"])
    [reg1] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY created_at, id LIMIT 1", [camp["event"]["id"]])
    await db.db.query("UPDATE event_registrations SET status = 'cancelled' WHERE id = $1", [reg1["id"]])
    await world.registered(parent, camp, playerId=noah["id"])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    rows = [i for i in seen["items"] if i["title"] == "Rebook clinic"]
    assert len(rows) == 1 and (rows[0]["status"] or {}).get("key") != "cancelled"
    days: dict[str, list] = {}
    for i in seen["items"]:
        if i["id"].startswith("signup:"):
            days.setdefault(i["link"]["dayId"], []).append(i)
    assert days and all(len(v) == 1 and (v[0]["status"] or {}).get("key") != "cancelled" for v in days.values())


async def test_two_cancelled_keep_only_the_last_row(database: db.Db) -> None:
    teacher, parent, noah, _ = await _cancelled_setup(database)
    clinic = await world.lesson(teacher, audience="all", capacity=8, title="Twice clinic", startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [clinic["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    await db.db.query("UPDATE bookings SET status = 'cancelled', cancel_reason_key = 'sick' WHERE session_id = $1", [srow["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    await db.db.query("UPDATE bookings SET status = 'cancelled', cancel_reason_key = 'weather' WHERE session_id = $1 AND status = 'confirmed'", [srow["id"]])
    bookings = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 ORDER BY created_at, id", [srow["id"]])
    camp = await world.camp(teacher, title="Twice Camp", audience="all")
    await world.registered(parent, camp, playerId=noah["id"])
    [reg1] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY created_at, id LIMIT 1", [camp["event"]["id"]])
    await db.db.query("UPDATE event_registrations SET status = 'cancelled' WHERE id = $1", [reg1["id"]])
    await world.registered(parent, camp, playerId=noah["id"])
    [reg2] = await db.db.query(
        "SELECT id FROM event_registrations WHERE event_id = $1 AND status <> 'cancelled' ORDER BY created_at, id LIMIT 1", [camp["event"]["id"]]
    )
    await db.db.query("UPDATE event_registrations SET status = 'cancelled' WHERE id = $1", [reg2["id"]])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    rows = [i for i in seen["items"] if i["title"] == "Twice clinic"]
    assert len(rows) == 1 and rows[0]["link"]["bookingId"] == bookings[-1]["id"]
    assert rows[0]["cancelReason"] == {"key": "weather", "label": "Weather"}
    days: dict[str, list] = {}
    for i in seen["items"]:
        if i["id"].startswith("signup:"):
            days.setdefault(i["link"]["dayId"], []).append(i)
    assert days and all(len(v) == 1 and v[0]["link"]["registrationId"] == reg2["id"] for v in days.values())


async def test_cancelled_row_stays_when_another_player_is_booked(database: db.Db) -> None:
    teacher, parent, noah, leo = await _cancelled_setup(database)
    clinic = await world.lesson(teacher, audience="all", capacity=8, title="Split clinic", startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [clinic["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    await db.db.query("UPDATE bookings SET status = 'cancelled', cancel_reason_key = 'sick' WHERE player_id = $1", [noah["id"]])
    await world.booked(parent, srow["id"], playerIds=[leo["id"]])
    camp = await world.camp(teacher, title="Split Camp", audience="all")
    await world.registered(parent, camp, playerId=noah["id"])
    await db.db.query("UPDATE event_registrations SET status = 'cancelled' WHERE event_id = $1", [camp["event"]["id"]])
    await world.registered(parent, camp, playerId=leo["id"])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    rows = [i for i in seen["items"] if i["title"] == "Split clinic"]
    assert sorted((r["status"] or {}).get("key") or "live" for r in rows) == ["cancelled", "live"]
    days: dict[str, list] = {}
    for i in seen["items"]:
        if i["id"].startswith("signup:"):
            days.setdefault(i["link"]["dayId"], []).append(i)
    assert days and all(len(v) == 2 for v in days.values())


async def test_invited_camp_day_does_not_hide_the_cancelled_row(database: db.Db) -> None:
    teacher, parent, noah, _ = await _cancelled_setup(database)
    camp = await world.camp(teacher, title="Invite Camp", audience="all")
    await world.registered(parent, camp, playerId=noah["id"])
    [reg1] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY created_at, id LIMIT 1", [camp["event"]["id"]])
    await db.db.query("UPDATE event_registrations SET status = 'cancelled' WHERE id = $1", [reg1["id"]])
    await world.registered(parent, camp, playerId=noah["id"])
    await db.db.query("UPDATE event_registrations SET status = 'invited' WHERE event_id = $1 AND status <> 'cancelled'", [camp["event"]["id"]])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    days: dict[str, list] = {}
    for i in seen["items"]:
        if i["id"].startswith("signup:"):
            days.setdefault(i["link"]["dayId"], []).append(i)
    assert days and all(len(v) == 1 and v[0]["link"]["registrationId"] == reg1["id"] for v in days.values())
    assert all((v[0]["status"] or {}).get("key") == "cancelled" for v in days.values())


async def test_a_cancelled_camp_day_keeps_its_number(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    camp = await world.camp(teacher, title="Winter Junior Camp")
    await world.registered(parent, camp)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [camp["event"]["id"]])
    assert len(days) == 3
    await db.db.query("UPDATE event_days SET status = 'cancelled', cancel_reason = 'Rain' WHERE id = $1", [days[1]["id"]])
    family = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    titles = [i["title"] for i in family["items"] if i["id"].startswith("signup:")]
    assert titles == ["Winter Junior Camp day 1", "Winter Junior Camp day 2", "Winter Junior Camp day 3"]
    coach = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(0), world.in_days(30))
    seen = [i["dayText"] for day in coach["days"] for i in day["items"] if i["id"].startswith("eventday:")]
    assert seen == ["Day 1 of 3", None, "Day 3 of 3"]
