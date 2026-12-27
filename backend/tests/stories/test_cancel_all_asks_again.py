from datetime import UTC, timedelta
from typing import Any

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import business_at, keyed

NOTHING = "Nothing was paid, so there’s nothing to refund."
OWED = "You still owe $30 in late cancellation fees."


class Weekly:
    def __init__(self, api: httpx.AsyncClient, coach: dict[str, str], dave: dict[str, str], ids: list[str]) -> None:
        self.api, self.coach, self.dave, self.ids = api, coach, dave, ids

    async def page(self, at: int) -> dict[str, Any]:
        seen = await self.api.get(f"/v1/bookings/{self.ids[at]}", headers=self.dave)
        assert seen.status_code == 200, seen.text[:300]
        return seen.json()

    async def cancel(self, at: int, version: str | None, every_date: bool = True) -> httpx.Response:
        body = {"allInSeries": True} if every_date else {}
        return await self.api.post(
            f"/v1/bookings/{self.ids[at]}/cancel", headers=keyed(self.dave), json={**body, "version": version, "reasonKey": "sick", "note": None}
        )

    async def stored(self) -> list[tuple[str, int | None]]:
        rows = await db.db.query(
            "SELECT b.status, b.balance_due_cents AS due FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = ANY($1) ORDER BY s.starts_at",
            [self.ids],
        )
        return [(row["status"], row["due"]) for row in rows]

    async def free_time_of_the_first_ends(self) -> None:
        [first] = await db.db.query("SELECT s.starts_at AS at FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE b.id = $1", [self.ids[0]])
        business_at((first["at"] - timedelta(hours=3)).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"))


@pytest.fixture
async def weekly(api: httpx.AsyncClient) -> Weekly:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=6000,
        methods=["cash", "venmo"],
        audience="all",
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
        startDate=world.in_days(3),
        endDate=world.in_days(5),
    )
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [lesson["offering"]["id"]])
    assert len(sessions) == 3
    ids = [(await world.booked(parent, session["id"], method="cash"))["booking"]["id"] for session in sessions]
    return Weekly(api, await on_the_phone(teacher), await on_the_phone(parent), ids)


@pytest.mark.parametrize("at", [0, 1, 2], ids=["page of the first date", "page of the second date", "page of the third date"])
async def test_a_date_that_turned_late_stops_cancel_all_until_the_new_sum_is_read(weekly: Weekly, at: int) -> None:
    old = await weekly.page(at)
    assert old["cancelQuote"] and NOTHING in old["cancelAll"]["confirm"] and "$30" not in old["cancelAll"]["confirm"]
    await weekly.free_time_of_the_first_ends()
    before = await weekly.stored()
    stale = await weekly.cancel(at, old["cancelQuote"]["version"])
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "version_changed"), stale.text[:300]
    assert await weekly.stored() == before and {status for status, _due in before} == {"confirmed"}
    now = await weekly.page(at)
    assert OWED in now["cancelAll"]["confirm"]
    assert stale.json()["error"]["details"]["cancelQuote"]["version"] == now["cancelQuote"]["version"] != old["cancelQuote"]["version"]
    again = await weekly.cancel(at, now["cancelQuote"]["version"])
    assert again.status_code == 200, again.text[:300]
    assert await weekly.stored() == [("late_cancelled", 3000), ("cancelled", None), ("cancelled", None)]


@pytest.mark.parametrize("late", [False, True], ids=["still free", "already late when the page opened"])
async def test_cancel_all_goes_through_at_once_when_nothing_changed(weekly: Weekly, late: bool) -> None:
    if late:
        await weekly.free_time_of_the_first_ends()
    page = await weekly.page(2)
    gone = await weekly.cancel(2, page["cancelQuote"]["version"])
    assert gone.status_code == 200, gone.text[:300]
    assert {status for status, _due in await weekly.stored()} == ({"late_cancelled", "cancelled"} if late else {"cancelled"})


async def test_a_single_date_isnt_held_up_by_another_date(weekly: Weekly) -> None:
    page = await weekly.page(2)
    await weekly.free_time_of_the_first_ends()
    gone = await weekly.cancel(2, page["cancelQuote"]["version"], every_date=False)
    assert gone.status_code == 200, gone.text[:300]
    assert [status for status, _due in await weekly.stored()] == ["confirmed", "confirmed", "cancelled"]


async def test_a_single_date_still_stops_when_its_own_sum_changed(weekly: Weekly) -> None:
    page = await weekly.page(0)
    await weekly.free_time_of_the_first_ends()
    stale = await weekly.cancel(0, page["cancelQuote"]["version"], every_date=False)
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "version_changed"), stale.text[:300]
    fresh = stale.json()["error"]["details"]["cancelQuote"]["version"]
    assert fresh == (await weekly.page(0))["cancelQuote"]["version"]
    assert (await weekly.cancel(0, fresh, every_date=False)).status_code == 200


@pytest.mark.parametrize("at", [0, 2])
async def test_money_that_came_in_meanwhile_stops_cancel_all_too(weekly: Weekly, at: int) -> None:
    page = await weekly.page(at)
    got = await weekly.api.post(f"/v1/coach/bookings/{weekly.ids[1]}/mark-paid", headers=keyed(weekly.coach), json={"method": "venmo"})
    assert got.is_success, got.text[:300]
    stale = await weekly.cancel(at, page["cancelQuote"]["version"])
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "version_changed"), stale.text[:300]
    now = await weekly.page(at)
    assert "$60" in now["cancelAll"]["confirm"]
    assert (await weekly.cancel(at, now["cancelQuote"]["version"])).status_code == 200


async def test_a_page_from_before_the_update_asks_once_more(weekly: Weekly) -> None:
    page = await weekly.page(2)
    first_part = page["cancelQuote"]["version"].split(".")[0]
    stale = await weekly.cancel(2, first_part)
    assert stale.status_code == 409, stale.text[:300]
    assert (await weekly.cancel(2, first_part, every_date=False)).status_code == 200


async def test_the_last_date_left_has_no_question_for_all(weekly: Weekly) -> None:
    for at in (0, 1):
        assert (await weekly.cancel(at, (await weekly.page(at))["cancelQuote"]["version"], every_date=False)).status_code == 200
    page = await weekly.page(2)
    assert page["cancelAll"] is None and "." not in page["cancelQuote"]["version"]
    assert (await weekly.cancel(2, page["cancelQuote"]["version"], every_date=False)).status_code == 200
