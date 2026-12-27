import datetime as dt
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

SHORT = ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")


async def _sessions(offering_id: str) -> list[dict]:
    return await db.db.query(
        "SELECT id, starts_at, ends_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at, id", [offering_id]
    )


async def _local(rows: list[dict], offering_id: str) -> list[dt.datetime]:
    [offering] = await db.db.query("SELECT timezone FROM offerings WHERE id = $1", [offering_id])
    zone = ZoneInfo(offering["timezone"])
    return [r["starts_at"].astimezone(zone) for r in rows]


def _expect_weekly(starts: list[dt.datetime]) -> str:
    days = sorted({(s.weekday() + 1) % 7 for s in starts})
    head = SHORT[days[0]] if len(days) == 1 else ", ".join(SHORT[d] for d in days[:-1]) + " and " + SHORT[days[-1]]
    return f"{head} 6–7 PM"


def _expect_dates(starts: list[dt.datetime]) -> str:
    labels = [f"{s.strftime('%a, %b')} {s.day}" for s in sorted(starts)]
    head = labels[0] if len(labels) == 1 else ", ".join(labels[:-1]) + " and " + labels[-1]
    return f"{head} · 6–7 PM"


async def _cards(api: httpx.AsyncClient, phone: dict[str, str], query: str) -> list[dict]:
    found = (await api.get("/v1/search", headers=phone, params={"q": query})).json()
    return found["sessions"]


async def test_weekly_class_is_one_card(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    parent = await world.player("Dave Kim")
    made = await world.lesson(teacher, title="Tuesday Clinic", capacity=8, repeatWeekdays=[2, 4])
    rows = await _sessions(made["offering"]["id"])
    assert len(rows) >= 2
    phone, parent_phone = await on_the_phone(await world.player("Sam Okafor")), await on_the_phone(parent)
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await world.booked(parent, rows[0]["id"], method="cash")
    cards = [c for c in await _cards(api, phone, "Tuesday Clinic") if c["title"] == "Tuesday Clinic"]
    assert len(cards) == 1
    [card] = cards
    assert card["scheduleText"] == _expect_weekly(await _local(rows, made["offering"]["id"]))
    assert card["sessionId"] == rows[0]["id"]
    assert card["link"] == f"/s/{rows[0]['id']}"
    assert card["spotsLeft"] == 7
    assert card["waitlistPosition"] is None
    mine_cards = [c for c in await _cards(api, parent_phone, "Tuesday Clinic") if c["title"] == "Tuesday Clinic"]
    assert mine_cards[0]["enrolled"] == [{"playerId": mine["id"], "name": "Dave Kim"}]


async def test_single_dates_list_each_date(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    phone = await on_the_phone(teacher)
    made = await world.lesson(teacher, title="Holiday Clinic", capacity=8)
    offering_id = made["offering"]["id"]
    added = await api.post(f"/v1/coach/offerings/{offering_id}/dates", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"date": world.in_days(9)})
    assert added.status_code in (200, 201), added.text[:300]
    rows = await _sessions(offering_id)
    assert len(rows) >= 2
    stranger = await on_the_phone(await world.player("Sam Okafor"))
    cards = [c for c in await _cards(api, stranger, "Holiday Clinic") if c["title"] == "Holiday Clinic"]
    assert len(cards) == 1
    assert cards[0]["scheduleText"] == _expect_dates(await _local(rows, offering_id))


async def test_waitlist_position_is_next_date_rank(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    made = await world.lesson(teacher, title="Tight Clinic", capacity=2, repeatWeekdays=[2, 4])
    rows = await _sessions(made["offering"]["id"])
    first = rows[0]["id"]
    people = [await world.player(name) for name in ("Maya Chen", "Sam Okafor", "Dave Kim", "Priya Nair")]
    phones = [await on_the_phone(p) for p in people]
    for phone in phones:
        made_booking = await api.post("/v1/bookings", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": first, "method": "cash"})
        assert made_booking.status_code == 201, made_booking.text[:300]

    async def position(phone: dict[str, str]) -> int | None:
        cards = [c for c in await _cards(api, phone, "Tight Clinic") if c["title"] == "Tight Clinic"]
        assert len(cards) == 1
        return cards[0]["waitlistPosition"]

    assert await position(phones[0]) is None
    assert await position(phones[1]) is None
    assert await position(phones[2]) == 1
    assert await position(phones[3]) == 2


async def test_private_lessons_stay_per_date(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await world.lesson(teacher, kind="private", title="Solo Hour", capacity=1, priceCents=0)
    await world.lesson(teacher, kind="private", title="Solo Hour", capacity=1, priceCents=0, startDate=world.in_days(3))
    stranger = await on_the_phone(await world.player("Sam Okafor"))
    cards = [c for c in await _cards(api, stranger, "Solo Hour") if c["title"] == "Solo Hour"]
    assert len(cards) == 2
    assert all(c["scheduleText"] is None and c["waitlistPosition"] is None for c in cards)


async def test_later_date_booking_shows_on_class_card(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    parent = await world.player("Dave Kim")
    made = await world.lesson(teacher, title="Later Clinic", capacity=8, repeatWeekdays=[2, 4])
    rows = await _sessions(made["offering"]["id"])
    assert len(rows) >= 2
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    friend = await world.player("Sam Okafor")
    await world.booked(parent, rows[1]["id"], method="cash")
    await world.booked(friend, rows[1]["id"], method="cash")
    phone = await on_the_phone(parent)
    cards = [c for c in await _cards(api, phone, "Later Clinic") if c["title"] == "Later Clinic"]
    assert len(cards) == 1
    assert cards[0]["booked"] is True
    assert cards[0]["enrolled"] == [{"playerId": mine["id"], "name": "Dave Kim"}]
    assert cards[0]["sessionId"] == rows[1]["id"]
    assert cards[0]["link"] == f"/s/{rows[1]['id']}"
    assert cards[0]["spotsLeft"] == 6
