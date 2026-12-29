import asyncio

from app.core import db as _db
from app.domains.accounts.service.first_join import record_group_first_join, tombstone_group_removal, tombstone_player_groups
from app.domains.chat.service.threads import sync_member_rows
from app.domains.students.service.groups import add_to_group, remove_from_group
from app.domains.students.service.people import create_group
from tests import world
from tests.api.people import on_the_phone, on_this_page
from tests.stories.test_first_join_locks import _admit_world, _cancel, _decision
from tests.stories.test_first_join_members import _members, _threads
from tests.two_at_once import Held, deadlock_count, gather_capped, waits_for_a_lock


async def _group_world(name="Maya Chen"):
    teacher, me, booking_id = await _admit_world(name)
    await _db.db.query("DELETE FROM chat_first_join")
    made = await create_group(_db.db, teacher["providerId"], "Crew", [me["playerId"]])
    await _db.db.query("DELETE FROM chat_first_join")
    return teacher, me, booking_id, made["groupId"]


async def test_removal_then_add_takes_membership_first(database):
    _, me, _, group_id = await _group_world()
    before = await deadlock_count()
    remove, add = Held(), Held()
    try:
        rt = await remove.__aenter__()
        await tombstone_group_removal(rt, group_id, [me["playerId"]])
        at = await add.__aenter__()

        async def add_then_commit():
            await at.query(
                "INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[])"
                " ON CONFLICT (group_id, player_id) DO UPDATE SET added_at = now()",
                [group_id, [me["playerId"]]],
            )
            await record_group_first_join(at, group_id, [me["playerId"]])
            await add.commit()

        task = asyncio.create_task(add_then_commit())
        assert await waits_for_a_lock("student_group_members")
        await rt.query("DELETE FROM student_group_members WHERE group_id = $1 AND player_id = ANY($2::text[])", [group_id, [me["playerId"]]])
        await remove.commit()
        await task
        assert await deadlock_count() == before
        rows = await _db.db.query("SELECT 1 FROM student_group_members WHERE group_id = $1", [group_id])
        assert len(rows) == 1
        assert await _decision(me["userId"]) == [False]
    finally:
        await _cancel(task)
        await remove.abort()
        await add.abort()


async def test_kid_removal_tombstones_every_group_first(database):
    _, me, _, group_id = await _group_world()
    before = await deadlock_count()
    remove, add = Held(), Held()
    try:
        rt = await remove.__aenter__()
        await tombstone_player_groups(rt, me["playerId"])
        at = await add.__aenter__()

        async def add_then_commit():
            await at.query(
                "INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[])"
                " ON CONFLICT (group_id, player_id) DO UPDATE SET added_at = now()",
                [group_id, [me["playerId"]]],
            )
            await record_group_first_join(at, group_id, [me["playerId"]])
            await add.commit()

        task = asyncio.create_task(add_then_commit())
        assert await waits_for_a_lock("student_group_members")
        await rt.query("DELETE FROM student_group_members WHERE player_id = $1", [me["playerId"]])
        await remove.commit()
        await task
        assert await deadlock_count() == before
        assert await _decision(me["userId"]) == [False]
    finally:
        await _cancel(task)
        await remove.abort()
        await add.abort()


async def test_group_add_racing_removal_many_rounds(database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=20, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    people = [await world.player(f"Tess Lin{chr(97 + i)}") for i in range(4)]
    for person in people:
        await world.booked(person, session["id"])
        await _db.db.query("UPDATE users SET show_name_in_new_groups = false WHERE id = $1", [person["userId"]])
    before = await deadlock_count()
    for round in range(12):
        await _db.db.query("DELETE FROM chat_first_join")
        made = await create_group(_db.db, teacher["providerId"], f"Crew {round}", [people[0]["playerId"]])
        group_id = made["groupId"]
        await _db.db.query("DELETE FROM chat_first_join")
        ops = []
        for i, person in enumerate(people):
            ops.append(add_to_group(_db.db, teacher["providerId"], group_id, [person["playerId"]]))
            ops.append(remove_from_group(_db.db, teacher["providerId"], group_id, [person["playerId"]]))
            if i == 0:
                ops.append(add_to_group(_db.db, teacher["providerId"], group_id, [person["playerId"]]))
        results = await gather_capped(4, *ops)
        for result in results:
            if isinstance(result, Exception):
                assert "deadlock" not in str(result).lower()
        members = await _db.db.query("SELECT player_id FROM student_group_members WHERE group_id = $1", [group_id])
        rows = await _db.db.query("SELECT user_id, show_name FROM chat_first_join WHERE source_id = $1", [group_id])
        assert len({row["user_id"] for row in rows}) == len(rows)
        assert all(row["show_name"] is False for row in rows)
        by_player = {person["playerId"]: person for person in people}
        for row in rows:
            assert row["user_id"] in {person["userId"] for person in people}
        for member in members:
            assert rows and any(row["user_id"] == by_player[member["player_id"]]["userId"] for row in rows)
    assert await deadlock_count() == before


async def test_cold_materialization_keeps_each_member_decision(api, database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=20, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    users, expected = [], {}
    for i in range(8):
        person = await world.player(f"Tess Lin{chr(97 + i)}")
        on = i % 2 == 0
        await _db.db.query("UPDATE users SET show_name_in_new_groups = $2 WHERE id = $1", [person["userId"], on])
        await world.booked(person, session["id"])
        expected[person["userId"]] = on
        users.append(person)
    [thread] = [row for row in await _threads(api, await on_the_phone(teacher)) if row["kind"] == "offering"]
    before = await deadlock_count()
    for round in range(6):
        await _db.db.query("DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2", [thread["id"], teacher["userId"]])
        reads = [_members(api, await on_this_page(person), thread["id"]) for person in users]
        flips = [
            _db.db.query("UPDATE users SET show_name_in_new_groups = $2 WHERE id = $1", [person["userId"], (round + i) % 2 == 0])
            for i, person in enumerate(users)
        ]
        results = await gather_capped(4, *reads, *flips, _members(api, await on_the_phone(teacher), thread["id"]))
        for result in results:
            if isinstance(result, Exception):
                assert "deadlock" not in str(result).lower()
        await _members(api, await on_the_phone(teacher), thread["id"])
        rows = await _db.db.query(
            "SELECT user_id, show_name FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2", [thread["id"], teacher["userId"]]
        )
        assert len(rows) == len(users)
        assert len({row["user_id"] for row in rows}) == len(rows)
        for row in rows:
            assert row["show_name"] is expected[row["user_id"]]
    assert await deadlock_count() == before


async def test_rows_only_sync_keeps_each_member_decision(api, database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=20, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    users, expected = [], {}
    for i in range(6):
        person = await world.player(f"Rae Quinn{chr(97 + i)}")
        on = i % 2 == 1
        await _db.db.query("UPDATE users SET show_name_in_new_groups = $2 WHERE id = $1", [person["userId"], on])
        await world.booked(person, session["id"])
        expected[person["userId"]] = on
        users.append(person)
    [thread] = [row for row in await _threads(api, await on_the_phone(teacher)) if row["kind"] == "offering"]
    before = await deadlock_count()
    for round in range(6):
        await _db.db.query("DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2", [thread["id"], teacher["userId"]])
        sync = Held()

        async def sync_then_commit(held=sync):
            st = await held.__aenter__()
            try:
                await sync_member_rows(st, thread["id"], "offering")
                await held.commit()
            except Exception:
                await held.abort()
                raise

        synced = asyncio.create_task(sync_then_commit())
        flips = [
            _db.db.query("UPDATE users SET show_name_in_new_groups = $2 WHERE id = $1", [person["userId"], (round + i) % 2 == 0])
            for i, person in enumerate(users)
        ]
        reads = [_members(api, await on_this_page(person), thread["id"]) for person in users]
        results = await gather_capped(4, synced, *flips, *reads)
        for result in results:
            if isinstance(result, Exception):
                assert "deadlock" not in str(result).lower()
        await sync_member_rows(_db.db, thread["id"], "offering")
        rows = await _db.db.query(
            "SELECT user_id, show_name FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2", [thread["id"], teacher["userId"]]
        )
        assert len(rows) == len(users)
        assert len({row["user_id"] for row in rows}) == len(rows)
        for row in rows:
            assert row["show_name"] is expected[row["user_id"]]
        await sync.abort()
    assert await deadlock_count() == before
