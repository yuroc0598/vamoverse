from datetime import timedelta

import httpx
import pytest

from app.core import clock, db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _thread, _verified_coach
from tests.api.test_v1_todo_movewords import _new


async def _series(api: httpx.AsyncClient, coach: dict[str, str], weekdays: list[int], title: str = "Junior Development") -> list[str]:
    made = await api.post(
        "/v1/coach/offerings",
        headers=_new(coach),
        json={
            "kind": "group",
            "title": title,
            "audience": "all",
            "capacity": 8,
            "priceCents": 2000,
            "methods": ["cash"],
            "startDate": (clock.business_now() + timedelta(days=3)).date().isoformat(),
            "repeatWeekdays": weekdays,
            "startTime": "16:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert made.is_success, made.text[:400]
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [made.json()["offering"]["id"]])
    return [row["id"] for row in rows]


async def _family(api: httpx.AsyncClient, name: str, kid: str, days: list[str]) -> tuple[dict[str, str], str]:
    parent = await world.player(name)
    child = await world.junior(parent, kid, 2014)
    phone = await on_the_phone(parent)
    for day in days:
        made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": day, "playerIds": [child["id"]], "method": "cash"})
        assert made.status_code == 201, made.text[:300]
    return phone, child["id"]


async def _change(api: httpx.AsyncClient, coach: dict[str, str], how: str, wish: dict, **more: str) -> httpx.Response:
    look = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    assert look.status_code == 200, look.text[:400]
    return await api.post(
        f"/v1/coach/{how}", headers=_new(coach), json={"wish": wish, "version": look.json()["version"], "reasonKey": "court_availability", **more}
    )


async def _hours(days: list[str]) -> set[int]:
    rows = await db.db.query(
        "SELECT DISTINCT extract(hour FROM starts_at AT TIME ZONE 'America/Los_Angeles')::int AS h FROM sessions WHERE id = ANY($1)", [days]
    )
    return {row["h"] for row in rows}


async def _lines(kind: str) -> list[str]:
    return [row["body"] for row in await db.db.query("SELECT body FROM messages WHERE update_kind = $1 ORDER BY id", [kind])]


@pytest.mark.parametrize("weekdays", [[2], [2, 4], [1, 3, 5]])
async def test_a_long_series_moves_at_once(api: httpx.AsyncClient, database: db.Db, weekdays: list[int]) -> None:
    coach = await on_the_phone(await _verified_coach())
    days = await _series(api, coach, weekdays)
    assert len(days) >= 12 * len(weekdays) - 2
    dave, _ = await _family(api, "Dave Kim", "Noah Kim", days[:3])
    done = await _change(api, coach, "move-now", {"sessionId": days[0], "startTime": "18:00", "scope": "from_then_on"})
    assert done.status_code == 200, done.text[:400]
    assert await _hours(days) == {18}
    cards = [i for i in (await _thread(api, dave))["open"] if i["kind"] == "move_ok"]
    assert cards and [d["sessionId"] for d in cards[0]["change"]["dates"]] == days[:3]
    lines = await _lines("change_request")
    assert lines and all(f" and make the same change on {len(days) - 1} more dates, " in line for line in lines), lines


@pytest.mark.parametrize("weekdays", [[2], [1, 3, 5]])
async def test_a_long_series_is_asked_and_answered(api: httpx.AsyncClient, database: db.Db, weekdays: list[int]) -> None:
    coach = await on_the_phone(await _verified_coach())
    days = await _series(api, coach, weekdays)
    dave, noah = await _family(api, "Dave Kim", "Noah Kim", days[:2])
    asked = await _change(api, coach, "move-requests", {"sessionId": days[0], "startTime": "18:00", "scope": "from_then_on"})
    assert asked.is_success, asked.text[:400]
    [card] = [i for i in (await _thread(api, dave))["open"] if i.get("change")]
    change = card["change"]
    said = await api.post(
        f"/v1/move-requests/{change['changeId']}/answers",
        headers=_new(dave),
        json={"version": change["version"], "answers": [{"playerId": noah, "choice": "yes"}]},
    )
    assert said.is_success, said.text[:400]
    assert await _hours(days) == {18}


async def test_four_dates_are_still_named_one_by_one(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await on_the_phone(await _verified_coach())
    days = await _series(api, coach, [2])
    await _family(api, "Dave Kim", "Noah Kim", [days[-4]])
    done = await _change(api, coach, "move-now", {"sessionId": days[-4], "startTime": "18:00", "scope": "from_then_on"})
    assert done.status_code == 200, done.text[:400]
    [line] = {line.split(" and make the same change on ")[1] for line in await _lines("change_request")}
    assert line.count(",") == 4 and " and " in line and "more dates" not in line


async def test_a_long_title_and_a_note_with_lines_never_stop_a_move(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await on_the_phone(await _verified_coach())
    days = await _series(api, coach, [2], title="Junior Development " + "for everybody who likes tennis " * 3)
    await _family(api, "Dave " + "K" * 60, "Noah Kim", [days[0]])
    done = await _change(
        api, coach, "move-now", {"sessionId": days[0], "startTime": "18:00", "scope": "from_then_on"}, note="The courts are wet.\nSorry!\n" + "x" * 90
    )
    assert done.status_code == 200, done.text[:400]
    assert await _hours(days) == {18}
