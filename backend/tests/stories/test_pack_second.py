import asyncio

import httpx

from app.core import db as _db
from app.core import ids
from app.domains.bookings.service.prepaid import take_prepaid_lesson
from app.domains.schedule.service.sessions import require_session
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.two_at_once import Held, waits_for_a_lock


async def _fixture(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach("Alex Race")
    await _db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    await api.patch("/v1/coach/pay-methods", headers=keyed(await on_the_phone(teacher)), json={"venmoHandle": "alex-tennis"})
    holder = await world.player("Maya Race")
    sessions = []
    for kind, at in (("hitting", "10:00"), ("group", "12:00")):
        group = await world.lesson(
            teacher, kind=kind, capacity=3, priceCents=4000, methods=["venmo"], acceptsCredits=True, startDate=world.in_days(4), startTime=at
        )
        sessions.append((await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]["id"])
    package_id = ids.new_id("pkg")
    await _db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) "
        "VALUES ($1, $2, 'Race fixture pack', 1, 4000, ARRAY['group','hitting'], 60)",
        [package_id, teacher["providerId"]],
    )
    purchases = []
    for index in range(2):
        purchase_id = ids.new_id("pkp")
        await _db.db.query(
            "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, status, expires_at) "
            "VALUES ($1, $2, $3, $4, ARRAY['group','hitting'], 1, 60, 'active', CASE WHEN $5::boolean THEN now() + interval '7 days' END)",
            [purchase_id, package_id, teacher["providerId"], holder["userId"], index == 0],
        )
        purchases.append(purchase_id)
    return {"teacher": teacher, "holder": holder, "sessions": sessions, "purchases": purchases}


async def _used(purchases: list) -> list:
    rows = await _db.db.query("SELECT credits_used AS used FROM package_purchases WHERE id = ANY($1::text[]) ORDER BY expires_at NULLS LAST, id", [purchases])
    return [r["used"] for r in rows]


async def test_second_purchase_spent_after_first_empties(api: httpx.AsyncClient, database) -> None:
    made = await _fixture(api)
    holder, sessions, purchases = made["holder"], made["sessions"], made["purchases"]
    first, second = Held(), Held()
    try:
        first_tx = await first.__aenter__()
        hitting = await require_session(first_tx, sessions[0])
        assert await take_prepaid_lesson(first_tx, holder["userId"], hitting) == purchases[0]

        async def spend_second() -> str:
            second_tx = await second.__aenter__()
            group = await require_session(second_tx, sessions[1])
            return await take_prepaid_lesson(second_tx, holder["userId"], group)

        task = asyncio.create_task(spend_second())
        assert await waits_for_a_lock("SELECT id FROM package_purchases%FOR UPDATE")
        await first.commit()
        assert await task == purchases[1]
        await second.commit()
        assert await _used(purchases) == [1, 1]
    finally:
        await first.abort()
        await second.abort()
