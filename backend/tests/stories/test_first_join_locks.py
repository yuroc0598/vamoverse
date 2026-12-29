import asyncio

from app.core import db as _db
from app.domains.accounts.service.accounts import set_show_name_in_new_groups
from app.domains.accounts.service.first_join import record_booking_first_join
from tests import world
from tests.two_at_once import Held, deadlock_count, gather_capped, waits_for_a_lock


async def _admit_world(name="Maya Chen"):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=10, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    me = await world.player(name)
    made = await world.booked(me, session["id"])
    await _db.db.query("DELETE FROM chat_first_join")
    return teacher, me, made["booking"]["id"]


async def _decision(user_id):
    rows = await _db.db.query("SELECT show_name FROM chat_first_join WHERE user_id = $1", [user_id])
    return [row["show_name"] for row in rows]


async def _cancel(task):
    if not task.done():
        task.cancel()
    await asyncio.gather(task, return_exceptions=True)


async def _pref(user_id, show):
    await _db.db.query("UPDATE users SET show_name_in_new_groups = $2 WHERE id = $1", [user_id, show])


async def test_join_first_toggle_second(database):
    _, me, booking_id = await _admit_world()
    join, toggle = Held(), Held()
    try:
        jt = await join.__aenter__()
        await record_booking_first_join(jt, booking_id, "requested")

        async def toggle_then_commit():
            tt = await toggle.__aenter__()
            await set_show_name_in_new_groups(tt, me, True)
            await toggle.commit()

        task = asyncio.create_task(toggle_then_commit())
        assert await waits_for_a_lock("FOR UPDATE")
        await join.commit()
        await task
        assert await _decision(me["userId"]) == [False]
        rows = await _db.db.query("SELECT show_name_in_new_groups AS v FROM users WHERE id = $1", [me["userId"]])
        assert rows[0]["v"] is True
    finally:
        await _cancel(task)
        await join.abort()
        await toggle.abort()


async def test_toggle_first_join_second(database):
    _, me, booking_id = await _admit_world()
    toggle, join = Held(), Held()
    try:
        tt = await toggle.__aenter__()
        await set_show_name_in_new_groups(tt, me, True)

        async def join_then_commit():
            jt = await join.__aenter__()
            await record_booking_first_join(jt, booking_id, "requested")
            await join.commit()

        task = asyncio.create_task(join_then_commit())
        assert await waits_for_a_lock("FOR SHARE")
        assert await _decision(me["userId"]) == []
        await toggle.commit()
        await task
        assert await _decision(me["userId"]) == [True]
    finally:
        await _cancel(task)
        await toggle.abort()
        await join.abort()


async def test_rolled_back_toggle_never_leaks(database):
    _, me, booking_id = await _admit_world()
    toggle, join = Held(), Held()
    try:
        tt = await toggle.__aenter__()
        await set_show_name_in_new_groups(tt, me, True)

        async def join_then_commit():
            jt = await join.__aenter__()
            await record_booking_first_join(jt, booking_id, "requested")
            await join.commit()

        task = asyncio.create_task(join_then_commit())
        assert await waits_for_a_lock("FOR SHARE")
        await toggle.abort()
        await task
        assert await _decision(me["userId"]) == [False]
        rows = await _db.db.query("SELECT show_name_in_new_groups AS v FROM users WHERE id = $1", [me["userId"]])
        assert rows[0]["v"] is False
    finally:
        await _cancel(task)
        await toggle.abort()
        await join.abort()


async def test_two_toggles_serialize_last_wins(database):
    _, me, _booking_id = await _admit_world()
    first, second = Held(), Held()
    try:
        ft = await first.__aenter__()
        await set_show_name_in_new_groups(ft, me, True)

        async def second_then_commit():
            st = await second.__aenter__()
            await set_show_name_in_new_groups(st, me, False)
            await second.commit()

        task = asyncio.create_task(second_then_commit())
        assert await waits_for_a_lock("FOR UPDATE")
        await first.commit()
        await task
        rows = await _db.db.query("SELECT show_name_in_new_groups AS v FROM users WHERE id = $1", [me["userId"]])
        assert rows[0]["v"] is False
    finally:
        await _cancel(task)
        await first.abort()
        await second.abort()


async def test_concurrent_booking_and_toggle_many_rounds(database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=40, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    users = [await world.player(f"Tess Lin{chr(97 + i)}") for i in range(6)]
    before = await deadlock_count()
    for round in range(6):
        results = await gather_capped(
            4,
            *[set_show_name_in_new_groups(_db.db, person, round % 2 == 0) for person in users],
            *[world.booked(person, session["id"]) for person in users],
        )
        for result in results:
            if isinstance(result, Exception):
                assert "deadlock" not in str(result).lower()
    for person in users:
        assert len(await _decision(person["userId"])) <= 1
    assert await deadlock_count() == before
