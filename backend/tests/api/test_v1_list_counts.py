import httpx

from app.core import db
from app.domains.chat.service.threads import offering_thread
from tests import world
from tests.api.people import on_the_phone
from tests.perf import counted


async def _seed(database: db.Db, coach: dict, n: int) -> None:
    from app.domains.chat.service.sending import send_message
    from app.domains.chat.service.threads import direct_thread

    for i in range(n):
        parent = await world.player(f"Dave Count {i}")
        thread_id = await direct_thread(database, coach["providerId"], parent["userId"])
        await send_message(database, coach, thread_id, f"hi {i}")


async def _seed_groups(database: db.Db, coach: dict, n: int) -> list[str]:

    out = []
    for i in range(n):
        parent = await world.player(f"Gail Group {i}")
        [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
        lesson = await world.lesson(coach, title=f"Grouped {i}", kind="group", audience="adults", capacity=8, startDate=world.in_days(2 + i))
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
        await world.booked(parent, session["id"], playerIds=[mine["id"]], method="cash")
        out.append(await offering_thread(database, coach["providerId"], lesson["offering"]["id"]))
    return out


async def _second_open(api: httpx.AsyncClient, coach: dict, n: int) -> list:
    phone = await on_the_phone(coach)
    first = await api.get("/v1/threads", headers=phone)
    assert first.status_code == 200, first.text[:200]
    assert len(first.json()["items"]) >= n
    async with counted() as calls:
        second = await api.get("/v1/threads", headers=phone)
        assert second.status_code == 200, second.text[:200]
    return calls


async def _check(api: httpx.AsyncClient, database: db.Db, n: int) -> None:
    teacher = await world.coach("Alex Count")
    await _seed(database, teacher, n)
    calls = await _second_open(api, teacher, n)
    assert len(calls) < 60, f"{n} chats: {len(calls)} queries"
    writes = [s for s, _ in calls if "conversation_members" in s and ("UPDATE" in s or "INSERT" in s)]
    assert writes == []


async def test_list_counts_for_5_chats(api: httpx.AsyncClient, database: db.Db) -> None:
    await _check(api, database, 5)


async def test_list_counts_for_50_chats(api: httpx.AsyncClient, database: db.Db) -> None:
    await _check(api, database, 50)


async def _check_groups(api: httpx.AsyncClient, database: db.Db, n: int) -> None:
    teacher = await world.coach("Alex Groups")
    await _seed_groups(database, teacher, n)
    calls = await _second_open(api, teacher, n)
    assert len(calls) < 60, f"{n} group chats: {len(calls)} queries"
    writes = [s for s, _ in calls if "conversation_members" in s and ("UPDATE" in s or "INSERT" in s)]
    assert writes == []


async def test_list_counts_for_5_group_chats(api: httpx.AsyncClient, database: db.Db) -> None:
    await _check_groups(api, database, 5)


async def test_list_counts_for_50_group_chats(api: httpx.AsyncClient, database: db.Db) -> None:
    await _check_groups(api, database, 50)


async def test_list_dates_count_matches_dates_page(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Match")
    [series] = await _seed_groups(database, teacher, 1)
    phone = await on_the_phone(teacher)
    listed = (await api.get("/v1/threads", headers=phone)).json()
    [row] = [t for t in listed["items"] if t["id"] == series]
    page = (await api.get(f"/v1/threads/{series}/dates", headers=phone)).json()
    assert row["datesCount"] == len(page["dates"]) > 0
