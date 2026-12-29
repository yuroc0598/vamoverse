import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

ZONE = "America/Los_Angeles"


async def _coach(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET timezone = $2 WHERE id = $1", [coach["providerId"], ZONE])
    return {"coach": coach, "phone": await on_the_phone(coach)}


async def _booked_private(api: httpx.AsyncClient, coach: dict, person, title: str, start: str) -> dict:
    lesson = await world.lesson(coach, kind="private", title=title, capacity=1, startTime=start, methods=["cash"], priceCents=9000, startDate=world.in_days(2))
    session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]]))[0]["id"]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [person["userId"]])
    mine = await on_the_phone(person)
    done = await api.post("/v1/bookings", headers=mine, json={"sessionId": session, "method": "cash"})
    assert done.status_code == 201, done.text[:200]
    return {"session": session, "booking": done.json()["booking"]["id"]}


async def _day_of(session_id: str) -> str:
    return (await db.db.query("SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS d FROM sessions s WHERE id = $1", [session_id]))[
        0
    ]["d"]


async def _items(api: httpx.AsyncClient, phone: dict, day: str) -> list:
    found = await api.get("/v1/coach/calendar/days", headers=phone, params={"from": day, "to": day})
    assert found.status_code == 200
    return next(d["items"] for d in found.json()["days"] if d["date"] == day)


async def test_pay_tag_paid_prepaid_unpaid(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    maya = await world.player("Maya Pay")
    paid = await _booked_private(api, made["coach"], maya, "Paid private", "09:00")
    marked = await api.post(
        f"/v1/coach/bookings/{paid['booking']}/mark-paid", headers={**made["phone"], "Idempotency-Key": "paid-one-01"}, json={"method": "cash"}
    )
    assert marked.status_code == 200, marked.text[:200]
    credit = await _booked_private(api, made["coach"], maya, "Credit private", "11:00")
    await db.db.query("UPDATE bookings SET payment_status = 'credit' WHERE id = $1", [credit["booking"]])
    due = await _booked_private(api, made["coach"], maya, "Due private", "14:00")
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1", [due["session"]])
    assert next(i for i in await _items(api, made["phone"], await _day_of(paid["session"])) if i["title"] == "Paid private")["payTag"] == {
        "kind": "paid",
        "text": "Paid",
    }
    assert next(i for i in await _items(api, made["phone"], await _day_of(credit["session"])) if i["title"] == "Credit private")["payTag"] == {
        "kind": "prepaid",
        "text": "Prepaid",
    }
    owing = next(i for i in await _items(api, made["phone"], await _day_of(due["session"])) if i["title"] == "Due private")
    assert owing["payTag"] is None
    assert "paid" in owing["notPaid"]


async def test_history_photo_before_after(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    maya = await world.player("Maya Photo")
    lesson = await world.lesson(made["coach"], kind="private", title="Old private", capacity=1, startTime="09:00", startDate=world.in_days(2))
    session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]]))[0]["id"]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
    done = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session, "method": "cash"})
    assert done.status_code == 201
    await db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1", [session]
    )
    player_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]]))[0]["id"]
    mine = await on_the_phone(maya)
    before = (await api.get(f"/v1/players/{player_id}/lessons", headers=mine)).json()
    assert len(before["items"]) == 1
    assert before["items"][0]["photoUrl"] is None
    await db.db.query("UPDATE users SET avatar_url = 'https://example.com/maya.jpg' WHERE id = $1", [maya["userId"]])
    after = (await api.get(f"/v1/players/{player_id}/lessons", headers=mine)).json()
    assert after["items"][0]["photoUrl"] == "https://example.com/maya.jpg"


async def test_solo_photo_and_tags_through_list(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    maya = await world.player("Maya Solo2")
    await db.db.query("UPDATE users SET avatar_url = 'https://example.com/maya.jpg' WHERE id = $1", [maya["userId"]])
    solo = await _booked_private(api, made["coach"], maya, "Solo private", "09:00")
    marked = await api.post(
        f"/v1/coach/bookings/{solo['booking']}/mark-paid", headers={**made["phone"], "Idempotency-Key": "paid-two-02"}, json={"method": "cash"}
    )
    assert marked.status_code == 200
    day = await _day_of(solo["session"])
    item = next(i for i in await _items(api, made["phone"], day) if i["title"] == "Solo private")
    assert (item["photoUrl"], item["payTag"]) == ("https://example.com/maya.jpg", {"kind": "paid", "text": "Paid"})
    listed = (await api.get("/v1/calendar", headers=made["phone"], params={"from": day, "to": day, "timezone": ZONE})).json()["items"]
    row = next(i for i in listed if i["title"] == "Solo private")
    assert (row["payTag"], row["photoUrl"]) == ({"kind": "paid", "text": "Paid"}, "https://example.com/maya.jpg")


async def test_settled_group_hides_paid_owing_keeps_cue(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    maya = await world.player("Maya Group")
    sam = await world.player("Sam Group")
    for person in (maya, sam):
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [person["userId"]])
    group = {"kind": "group", "capacity": 4, "methods": ["cash"], "priceCents": 5000, "startDate": world.in_days(2)}
    settled = await world.lesson(made["coach"], title="Settled clinic", **group)
    owing = await world.lesson(made["coach"], title="Owing clinic", **group)
    settled_id = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [settled["offering"]["id"]]))[0]["id"]
    owing_id = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [owing["offering"]["id"]]))[0]["id"]
    for person in (maya, sam):
        done = await api.post("/v1/bookings", headers=await on_the_phone(person), json={"sessionId": settled_id, "method": "cash"})
        marked = await api.post(
            f"/v1/coach/bookings/{done.json()['booking']['id']}/mark-paid",
            headers={**made["phone"], "Idempotency-Key": f"paid-{person['userId']}"},
            json={"method": "cash"},
        )
        assert marked.status_code == 200
    done = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": owing_id, "method": "cash"})
    assert done.status_code == 201
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1", [owing_id])
    settled_row = next(i for i in await _items(api, made["phone"], await _day_of(settled_id)) if i["title"] == "Settled clinic")
    assert (settled_row["payTag"], settled_row["notPaid"]) == (None, None)
    owing_row = next(i for i in await _items(api, made["phone"], await _day_of(owing_id)) if i["title"] == "Owing clinic")
    assert owing_row["payTag"] is None
    assert "paid" in owing_row["notPaid"]
