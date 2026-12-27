from datetime import timedelta

import httpx
import pytest

from app.core import clock, db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_move_now_cards import _cards, _day, _tap_ok
from tests.api.test_v1_todo_moves import _thread, _verified_coach
from tests.api.test_v1_todo_movewords import _new


async def _court(api: httpx.AsyncClient, coach: dict[str, str], name: str) -> str:
    made = await api.post("/v1/coach/courts", headers=_new(coach), json={"name": name})
    assert made.is_success, made.text[:300]
    return made.json()["id"]


async def _class(api: httpx.AsyncClient, kind: str = "group") -> tuple[dict[str, str], dict[str, str], list[str], list[str], str, str]:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    old, new = await _court(api, coach, "Fremont Tennis Center"), await _court(api, coach, "Central Park Courts")
    made = await api.post(
        "/v1/coach/offerings",
        headers=_new(coach),
        json={
            "kind": kind,
            "title": "Junior Development (10–14)" if kind == "group" else "Private lesson",
            "audience": "all",
            "capacity": 8 if kind == "group" else 1,
            "priceCents": 2000,
            "methods": ["cash"],
            "courtId": old,
            "startDate": await _day(3),
            "repeatWeekdays": [2, 4],
            "startTime": "16:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert made.is_success, made.text[:300]
    offering = made.json()["offering"]["id"]
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering])
    dave = await world.player("Dave Kim")
    kids = [(await world.junior(dave, name, 2014))["id"] for name in (("Noah Kim", "Leo Kim") if kind == "group" else ("Noah Kim",))]
    phone = await on_the_phone(dave)
    days = [r["id"] for r in rows]
    for day in days[:4]:
        booked = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": day, "playerIds": kids, "method": "cash"})
        assert booked.status_code == 201, booked.text[:300]
    return coach, phone, days, kids, offering, new


@pytest.mark.parametrize("kind", ["group", "private"])
async def test_another_court_for_the_whole_series_is_one_card(api: httpx.AsyncClient, database: db.Db, kind: str) -> None:
    coach, dave, days, _, offering, new = await _class(api, kind)
    saved = await api.patch(f"/v1/coach/offerings/{offering}", headers=_new(coach), json={"courtId": new})
    assert saved.status_code == 200, saved.text[:300]
    [card] = await _cards(api, dave)
    dates = card["change"]["dates"]
    assert [d["sessionId"] for d in dates] == days[:4]
    assert all((d["old"]["place"], d["new"]["place"]) == ("Fremont Tennis Center", "Central Park Courts") for d in dates)
    assert "keep" in card["rule"] and "new place doesn’t work" in card["rule"]
    assert (await _tap_ok(api, dave, card)).status_code == 200
    assert await _cards(api, dave) == []
    done = [i for i in (await _thread(api, dave))["done"] if i["kind"] == "move_ok"]
    assert [d["outcome"] for d in done] == ["Confirmed the new place"]


async def test_another_court_for_one_date_is_one_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, days, _, _, new = await _class(api)
    saved = await api.patch(f"/v1/coach/sessions/{days[1]}", headers=_new(coach), json={"courtId": new})
    assert saved.status_code == 200, saved.text[:300]
    [card] = await _cards(api, dave)
    [date] = card["change"]["dates"]
    assert date["sessionId"] == days[1] and date["new"]["place"] == "Central Park Courts"
    assert (await _tap_ok(api, dave, card)).status_code == 200
    assert await _cards(api, dave) == []


async def test_a_class_without_a_family_or_with_the_same_place_writes_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, _, _, offering, new = await _class(api)
    same = await api.patch(f"/v1/coach/offerings/{offering}", headers=_new(coach), json={"title": "Junior Development"})
    assert same.status_code == 200 and await _cards(api, dave) == []
    assert await db.db.query("SELECT 1 FROM move_changes") == []
    empty = await api.post(
        "/v1/coach/offerings",
        headers=_new(coach),
        json={
            "kind": "group",
            "title": "Empty",
            "audience": "all",
            "capacity": 4,
            "priceCents": 0,
            "methods": [],
            "startDate": (clock.business_now() + timedelta(days=5)).date().isoformat(),
            "startTime": "09:00",
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    moved = await api.patch(f"/v1/coach/offerings/{empty.json()['offering']['id']}", headers=_new(coach), json={"courtId": new})
    assert moved.status_code == 200 and await db.db.query("SELECT 1 FROM move_changes") == []
