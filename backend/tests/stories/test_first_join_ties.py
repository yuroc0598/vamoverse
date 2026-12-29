from datetime import date

import pytest

from app.core import db as _db
from app.domains.accounts.service.first_join import record_booking_first_join, record_group_first_join, record_registration_first_join
from app.domains.chat.service.threads import sync_member_rows, sync_members
from app.domains.students.service.groups import add_to_group, remove_from_group
from app.domains.students.service.people import create_group
from tests import world
from tests.api.people import on_the_phone, on_this_page
from tests.stories.test_first_join_locks import _admit_world, _decision
from tests.stories.test_first_join_members import _members, _threads
from tests.two_at_once import Held
from tests.world import in_days


async def test_booking_ties_decide_only_same_player(database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=10, priceCents=5000, methods=["cash"], audience="all", repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 2", [offering["offering"]["id"]])
    assert len(sessions) == 2
    same = await world.player("Maya Chen")
    first = await world.booked(same, sessions[0]["id"])
    first_id = first["booking"]["id"]
    across = await world.player("Dana Cruz")
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = ANY($1)", [[same["userId"], across["userId"]]])
    kid = await world.junior(across, "Leo Cruz", date.fromisoformat(in_days(0)).year - 10)
    second = await world.booked(same, sessions[1]["id"])
    across_booking = await world.booked(across, sessions[1]["id"])
    await _db.db.query(
        "INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name,"
        " booked_by_user_id, status, pay_method, price_cents, payment_status)"
        " SELECT 'bkg_kid', session_id, offering_id, provider_id, $2, 'Leo Cruz',"
        " booked_by_user_id, 'confirmed', pay_method, price_cents, 'due' FROM bookings WHERE id = $1",
        [across_booking["booking"]["id"], kid["id"]],
    )
    await _db.db.query(
        "UPDATE bookings SET created_at = '2030-01-01T00:00:00Z' WHERE id = ANY($1)",
        [[first_id, second["booking"]["id"], across_booking["booking"]["id"], "bkg_kid"]],
    )
    await _db.db.query("DELETE FROM conversation_members")
    await _db.db.query("DELETE FROM chat_first_join")
    await record_booking_first_join(_db.db, first_id, "requested")
    await record_booking_first_join(_db.db, across_booking["booking"]["id"], "requested")
    assert await _decision(same["userId"]) == [True]
    assert await _decision(across["userId"]) == []


async def test_registration_ties_decide_only_same_player(database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    event = await world.camp(teacher)
    same = await world.player("Maya Chen")
    across = await world.player("Dana Cruz")
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = ANY($1)", [[same["userId"], across["userId"]]])
    kid = await world.junior(across, "Leo Cruz", date.fromisoformat(in_days(0)).year - 10)
    await world.registered(same, event)
    await world.registered(across, event)
    mine = (await _db.db.query("SELECT id FROM event_registrations WHERE booked_by_user_id = $1", [same["userId"]]))[0]["id"]
    theirs = (await _db.db.query("SELECT id FROM event_registrations WHERE booked_by_user_id = $1", [across["userId"]]))[0]["id"]
    await _db.db.query(
        "INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name,"
        " booked_by_user_id, status, price_cents, payment_status, photo_consent)"
        " SELECT $1, event_id, option_id, provider_id, $3, 'Leo Cruz', booked_by_user_id, $4,"
        " 0, 'none', photo_consent FROM event_registrations WHERE id = $2",
        ["reg_same_tie", mine, same["playerId"], "cancelled"],
    )
    await _db.db.query(
        "INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name,"
        " booked_by_user_id, status, price_cents, payment_status, photo_consent)"
        " SELECT $1, event_id, option_id, provider_id, $3, 'Leo Cruz', booked_by_user_id, $4,"
        " 0, 'none', photo_consent FROM event_registrations WHERE id = $2",
        ["reg_kid_tie", theirs, kid["id"], "confirmed"],
    )
    await _db.db.query("UPDATE event_registrations SET created_at = '2030-01-01T00:00:00Z' WHERE id = ANY($1)", [[mine, "reg_same_tie", theirs, "reg_kid_tie"]])
    await _db.db.query("DELETE FROM chat_first_join")
    await record_registration_first_join(_db.db, mine, "waitlisted")
    await record_registration_first_join(_db.db, theirs, "waitlisted")
    assert await _decision(same["userId"]) == [True]
    assert await _decision(across["userId"]) == []


async def test_blocked_account_gets_no_registration_or_group_decision(database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    event = await world.camp(teacher)
    me = await world.player("Maya Chen")
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me["userId"]])
    await world.registered(me, event)
    reg_id = (await _db.db.query("SELECT id FROM event_registrations WHERE booked_by_user_id = $1", [me["userId"]]))[0]["id"]
    await _db.db.query("DELETE FROM chat_first_join")
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], me["userId"]])
    await record_registration_first_join(_db.db, reg_id, "waitlisted")
    assert await _decision(me["userId"]) == []
    await _db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1", [teacher["providerId"]])
    teacher2, me2, _booking_id = await _admit_world("Maya Chen")
    await _db.db.query("DELETE FROM chat_first_join")
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me2["userId"]])
    made = await create_group(_db.db, teacher2["providerId"], "Crew", [me2["playerId"]])
    await _db.db.query("DELETE FROM chat_first_join")
    await _db.db.query("DELETE FROM conversation_members WHERE conversation_id IN (SELECT id FROM conversations WHERE group_id = $1)", [made["groupId"]])
    await record_group_first_join(_db.db, made["groupId"], [me2["playerId"]])
    assert await _decision(me2["userId"]) == [True]
    await _db.db.query("DELETE FROM chat_first_join")
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher2["providerId"], me2["userId"]])
    await record_group_first_join(_db.db, made["groupId"], [me2["playerId"]])
    assert await _decision(me2["userId"]) == []


async def test_join_on_then_block_unblock_before_first_read_keeps_choice(api, database):
    teacher, me, booking_id = await _admit_world("Maya Chen")
    sam = await world.player("Sam Okafor")
    [session_id] = [row["session_id"] for row in await _db.db.query("SELECT session_id FROM bookings WHERE id = $1", [booking_id])]
    await world.booked(sam, session_id)
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me["userId"]])
    await _db.db.query("DELETE FROM chat_first_join")
    await record_booking_first_join(_db.db, booking_id, "requested")
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], me["userId"]])
    await _db.db.query("UPDATE users SET show_name_in_new_groups = false WHERE id = $1", [me["userId"]])
    [thread] = [row for row in await _threads(api, await on_the_phone(teacher)) if row["kind"] == "offering"]
    assert (
        await _db.db.query("SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL", [thread["id"], me["userId"]])
        != []
    )
    await _db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [teacher["providerId"], me["userId"]])
    await _members(api, await on_this_page(sam), thread["id"])
    rows = await _db.db.query("SELECT show_name AS show FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread["id"], me["userId"]])
    assert [row["show"] for row in rows] == [True]


async def test_rows_only_sync_needs_no_allocator(api, database):
    teacher, me, booking_id = await _admit_world("Maya Chen")
    sam = await world.player("Sam Okafor")
    [session_id] = [row["session_id"] for row in await _db.db.query("SELECT session_id FROM bookings WHERE id = $1", [booking_id])]
    await world.booked(sam, session_id)
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me["userId"]])
    [thread] = [row for row in await _threads(api, await on_the_phone(teacher)) if row["kind"] == "offering"]
    await _db.db.query("UPDATE users SET show_name_in_new_groups = false WHERE id = $1", [sam["userId"]])
    await _db.db.query("DELETE FROM conversation_members")
    await _db.db.query("DELETE FROM chat_first_join")
    for row in await _db.db.query("SELECT id, booked_by_user_id FROM bookings WHERE session_id = $1", [session_id]):
        await record_booking_first_join(_db.db, row["id"], "requested")
    await _db.db.query("DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2", [thread["id"], teacher["userId"]])
    await _db.db.query(
        "CREATE FUNCTION no_alias_writes() RETURNS trigger LANGUAGE plpgsql AS"
        " $$ BEGIN IF NEW.alias IS DISTINCT FROM OLD.alias"
        " OR NEW.alias_noun IS DISTINCT FROM OLD.alias_noun"
        " THEN RAISE EXCEPTION 'alias writes unavailable'; END IF; RETURN NEW; END $$"
    )
    await _db.db.query("CREATE TRIGGER no_alias_writes_t BEFORE UPDATE ON conversation_members FOR EACH ROW EXECUTE FUNCTION no_alias_writes()")
    try:
        await _db.db.query("UPDATE users SET show_name_in_new_groups = false WHERE id = $1", [me["userId"]])
        await sync_member_rows(_db.db, thread["id"], "offering")
        assert (
            await _db.db.query(
                "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND alias IS NOT NULL AND user_id <> $2", [thread["id"], teacher["userId"]]
            )
            == []
        )
        await _db.db.query("DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2", [thread["id"], teacher["userId"]])

        sync = Held()
        st = await sync.__aenter__()
        await sync_member_rows(st, thread["id"], "offering")
        await sync.commit()
        rows = await _db.db.query(
            "SELECT user_id, show_name, alias, alias_noun FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2",
            [thread["id"], teacher["userId"]],
        )
        assert len(rows) == 2
        assert all([row["alias"], row["alias_noun"]] == [None, None] for row in rows)
        by_user = {row["user_id"]: row for row in rows}
        assert by_user[me["userId"]]["show_name"] is True
        assert by_user[sam["userId"]]["show_name"] is False
        with pytest.raises(RuntimeError, match="inside a transaction use syncMemberRows"):
            sync2 = Held()
            st2 = await sync2.__aenter__()
            try:
                await sync_members(st2, thread["id"], "offering")
            finally:
                await sync2.abort()
    finally:
        await _db.db.query("DROP TRIGGER no_alias_writes_t ON conversation_members")
        await _db.db.query("DROP FUNCTION no_alias_writes()")


async def test_group_delete_and_readd_never_reapplies_current_setting(api, database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=10, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await world.booked(maya, session["id"])
    await world.booked(sam, session["id"])
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [maya["userId"]])
    made = await create_group(_db.db, teacher["providerId"], "Drill crew", [maya["playerId"], sam["playerId"]])
    maya_phone = await on_the_phone(maya)
    seen = await _members(api, maya_phone, made["threadId"])
    assert any(row.get("label") == "Maya Chen" for row in seen["members"])
    await remove_from_group(_db.db, teacher["providerId"], made["groupId"], [maya["playerId"], sam["playerId"]])
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [sam["userId"]])
    await add_to_group(_db.db, teacher["providerId"], made["groupId"], [maya["playerId"], sam["playerId"]])
    await _members(api, maya_phone, made["threadId"])
    rows = await _db.db.query(
        "SELECT user_id, show_name AS show FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2", [made["threadId"], teacher["userId"]]
    )
    by_user = {row["user_id"]: row for row in rows}
    assert by_user[sam["userId"]]["show"] is False
    assert by_user[maya["userId"]]["show"] is True


async def test_member_added_after_migration_window_stays_aliased(api, database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=10, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await world.booked(maya, session["id"])
    await world.booked(sam, session["id"])
    made = await create_group(_db.db, teacher["providerId"], "Drill crew", [sam["playerId"]])
    await _db.db.query("DELETE FROM chat_first_join")
    await _db.db.query("UPDATE student_groups SET created_at = created_at - interval '400 days' WHERE id = $1", [made["groupId"]])
    await _db.db.query("UPDATE schema_migrations SET applied_at = now() WHERE version = '0070_chat_first_join.sql'")
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [maya["userId"]])
    await add_to_group(_db.db, teacher["providerId"], made["groupId"], [maya["playerId"]])
    seen = await _members(api, await on_the_phone(sam), made["threadId"])
    assert "Maya Chen" not in str(seen)
    rows = await _db.db.query(
        "SELECT show_name AS show FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [made["threadId"], maya["userId"]]
    )
    assert [row["show"] for row in rows] == [False]
