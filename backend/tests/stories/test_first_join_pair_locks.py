import asyncio
import time

from app.core import db as _db
from app.domains.accounts.service.first_join import record_booking_first_join
from app.domains.students.service.blocking import block
from app.domains.students.service.blocks import unblock
from tests import world
from tests.stories.test_first_join_locks import _admit_world, _cancel, _decision
from tests.two_at_once import Held, deadlock_count, waits_for_a_lock


async def test_block_in_progress_admission_does_not_wait(database):
    teacher, me, booking_id = await _admit_world()
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me["userId"]])
    blocking, admitting = Held(), Held()
    try:
        bt = await blocking.__aenter__()
        await block(bt, teacher["providerId"], me["userId"])
        at = await admitting.__aenter__()
        started = time.monotonic()
        await record_booking_first_join(at, booking_id, "requested")
        assert time.monotonic() - started < 2
        await admitting.commit()
        await blocking.commit()
        assert await _decision(me["userId"]) == []
    finally:
        await admitting.abort()
        await blocking.abort()


async def test_admission_first_block_queues_behind_it(database):
    teacher, me, booking_id = await _admit_world()
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me["userId"]])
    before = await deadlock_count()
    admitting, blocking = Held(), Held()
    try:
        at = await admitting.__aenter__()
        await record_booking_first_join(at, booking_id, "requested")

        async def block_then_commit():
            bt = await blocking.__aenter__()
            await block(bt, teacher["providerId"], me["userId"])
            await blocking.commit()

        task = asyncio.create_task(block_then_commit())
        assert await waits_for_a_lock("pg_advisory_xact_lock")
        await admitting.commit()
        await task
        assert await _decision(me["userId"]) == [True]
        rows = await _db.db.query("SELECT 1 FROM provider_blocks WHERE user_id = $1", [me["userId"]])
        assert len(rows) == 1
        assert await deadlock_count() == before
    finally:
        await _cancel(task)
        await admitting.abort()
        await blocking.abort()


async def test_pending_booking_racing_block_decides_first(database):
    teacher, me, booking_id = await _admit_world()
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me["userId"]])
    await _db.db.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [booking_id])
    before = await deadlock_count()
    admitting, blocking = Held(), Held()
    try:
        at = await admitting.__aenter__()
        await at.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [booking_id])
        await record_booking_first_join(at, booking_id, "requested")

        async def block_then_commit():
            bt = await blocking.__aenter__()
            await block(bt, teacher["providerId"], me["userId"])
            await blocking.commit()

        task = asyncio.create_task(block_then_commit())
        assert await waits_for_a_lock("pg_advisory_xact_lock")
        await admitting.commit()
        await task
        assert await _decision(me["userId"]) == [True]
        assert await deadlock_count() == before
    finally:
        await _cancel(task)
        await admitting.abort()
        await blocking.abort()


async def test_two_admissions_share_the_pair_lock(database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    first_offering = await world.lesson(teacher, kind="group", capacity=10, priceCents=5000, methods=["cash"], audience="all", startTime="10:00")
    second_offering = await world.lesson(teacher, kind="group", capacity=10, priceCents=5000, methods=["cash"], audience="all", startTime="18:00")
    me = await world.player("Maya Chen")
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me["userId"]])
    first_id, second_id = None, None
    for offering in (first_offering, second_offering):
        [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
        made = await world.booked(me, session["id"])
        if first_id is None:
            first_id = made["booking"]["id"]
        else:
            second_id = made["booking"]["id"]
    await _db.db.query("DELETE FROM chat_first_join")
    first, second = Held(), Held()
    try:
        ft = await first.__aenter__()
        st = await second.__aenter__()
        await record_booking_first_join(ft, first_id, "requested")
        started = time.monotonic()
        await record_booking_first_join(st, second_id, "requested")
        assert time.monotonic() - started < 2
        await first.commit()
        await second.commit()
        assert await _decision(me["userId"]) == [True, True]
    finally:
        await first.abort()
        await second.abort()


async def test_expired_source_racing_block_decides_nothing(database):
    teacher, me, booking_id = await _admit_world()
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me["userId"]])
    await _db.db.query("UPDATE bookings SET status = 'expired' WHERE id = $1", [booking_id])
    blocking, paying = Held(), Held()
    try:
        bt = await blocking.__aenter__()
        await block(bt, teacher["providerId"], me["userId"])
        pt = await paying.__aenter__()
        await pt.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [booking_id])
        await record_booking_first_join(pt, booking_id, "expired")
        await paying.commit()
        await blocking.commit()
        assert await _decision(me["userId"]) == []
    finally:
        await paying.abort()
        await blocking.abort()


async def test_block_committed_before_admission_leaves_it_aliased(database):
    teacher, me, booking_id = await _admit_world()
    await _db.db.query("UPDATE users SET show_name_in_new_groups = true WHERE id = $1", [me["userId"]])
    await _db.db.query("DELETE FROM chat_first_join")
    await block(_db.db, teacher["providerId"], me["userId"])
    await record_booking_first_join(_db.db, booking_id, "requested")
    assert await _decision(me["userId"]) == []
    await unblock(_db.db, teacher["providerId"], me["userId"])
    assert await _decision(me["userId"]) == []
