from datetime import UTC, date, timedelta

import httpx
import pytest

from app.core import db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import run_effects
from tests import world
from tests.stories.conftest import business_at, keyed
from tests.stories.test_move_requests import _coach, _family, _pay


async def _weekly(api: httpx.AsyncClient, methods: list[str] | None = None, **more: object) -> tuple[dict[str, str], str, str, list[dict]]:
    teacher, _ = await _coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [teacher["providerId"]])
    start = date.today() + timedelta(days=3)
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=6,
        priceCents=3000,
        methods=methods or ["card", "venmo"],
        audience="juniors",
        startTime="18:00",
        startDate=start.isoformat(),
        endDate=(start + timedelta(days=15)).isoformat(),
        repeatWeekdays=[start.isoweekday() % 7],
        **more,
    )
    dates = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [lesson["offering"]["id"]])
    assert len(dates) >= 3
    _, mine, noah, leo = await _family(api)
    return mine, noah, leo, dates


async def _book(api: httpx.AsyncClient, mine: dict[str, str], players: list[str], dates: list[dict]) -> None:
    made = await api.post(
        "/v1/bookings",
        headers=keyed(mine),
        json={"sessionId": dates[0]["id"], "playerIds": players, "method": "card", "repeat": {"untilDate": dates[-1]["starts_at"].date().isoformat()}},
    )
    assert made.status_code == 201, made.text[:400]
    for _ in dates:
        held = await db.db.query("SELECT id FROM bookings WHERE status = 'held' ORDER BY id LIMIT 1")
        if not held:
            break
        await _pay(api, mine, held[0]["id"])
    assert not await db.db.query("SELECT id FROM bookings WHERE status = 'held'")


async def _line(api: httpx.AsyncClient, mine: dict[str, str], player: str) -> str:
    [row] = await db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = $1 AND b.status = 'confirmed' ORDER BY s.starts_at LIMIT 1",
        [player],
    )
    seen = await api.get(f"/v1/bookings/{row['id']}", headers=mine)
    assert seen.status_code == 200, seen.text[:300]
    page = seen.json()
    planned = page["plannedCharge"]
    return f"{page['summaryText']} | {planned['totalCents'] if planned else None}"


@pytest.mark.parametrize("children", [1, 2])
async def test_the_line_names_what_the_card_pays_for_each_date(api: httpx.AsyncClient, database: db.Db, children: int) -> None:
    mine, noah, leo, dates = await _weekly(api)
    await _book(api, mine, [noah, leo][:children], dates)
    said = await _line(api, mine, noah)
    want = {1: ("$31.21 ($30 + $1.21 card fee)", 3121), 2: ("$62.11 ($60 + $2.11 card fee)", 6211)}[children]
    assert f"Your card is charged {want[0]} the day before each lesson." in said, said
    assert said.endswith(f"| {want[1]}")
    business_at((dates[0]["starts_at"] - timedelta(hours=20)).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    await run_effects(db.db, await charge_day_before(db.db))
    paid = await db.db.query("SELECT amount_cents + processing_fee_cents AS total FROM payments WHERE mode = 'off_session'")
    assert sum(p["total"] for p in paid) == want[1]
    after = await _line(api, mine, noah)
    assert f"is charged now (${want[1] / 100:.2f}); the rest the day before each lesson." in after, after


async def test_the_line_names_no_amount_when_a_date_is_for_one_child_only(api: httpx.AsyncClient, database: db.Db) -> None:
    mine, noah, leo, dates = await _weekly(api)
    alone = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": dates[1]["id"], "playerIds": [leo], "method": "venmo"})
    assert alone.status_code == 201, alone.text[:300]
    await _book(api, mine, [noah, leo], dates)
    said = await _line(api, mine, noah)
    assert "Your card is charged the day before each lesson." in said, said
    assert "$31.21" not in said and said.endswith("| 6211")


def _head(starts_at) -> str:
    from app.shared.time import format_date_time

    return format_date_time(starts_at, "America/Los_Angeles", {"weekday": None, "hour": None, "minute": None})


async def _book_one(api: httpx.AsyncClient, mine: dict[str, str], players: list[str], session_id: str, method: str) -> None:
    made = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session_id, "playerIds": players, "method": method})
    assert made.status_code == 201, made.text[:400]
    while True:
        held = await db.db.query("SELECT id FROM bookings WHERE status = 'held' ORDER BY id LIMIT 1")
        if not held:
            break
        await _pay(api, mine, held[0]["id"])


async def _book_card_through(api: httpx.AsyncClient, mine: dict[str, str], players: list[str], dates: list[dict], until: int) -> None:
    made = await api.post(
        "/v1/bookings",
        headers=keyed(mine),
        json={"sessionId": dates[0]["id"], "playerIds": players, "method": "card", "repeat": {"untilDate": dates[until]["starts_at"].date().isoformat()}},
    )
    assert made.status_code == 201, made.text[:400]
    while True:
        held = await db.db.query("SELECT id FROM bookings WHERE status = 'held' ORDER BY id LIMIT 1")
        if not held:
            break
        await _pay(api, mine, held[0]["id"])
    assert not await db.db.query("SELECT id FROM bookings WHERE status = 'held'")


@pytest.mark.parametrize("children", [1, 2])
@pytest.mark.parametrize("prior", ["venmo", "cash"])
async def test_the_line_names_the_charged_date_when_one_date_is_paid_another_way(api: httpx.AsyncClient, database: db.Db, children: int, prior: str) -> None:
    mine, noah, leo, dates = await _weekly(api, methods=["card", "venmo", "cash"] if prior == "cash" else None)
    first, second = dates[0], dates[1]
    await _book_one(api, mine, [leo], second["id"], prior)
    await _book_card_through(api, mine, [leo, noah][:children], dates, 1)
    said = await _line(api, mine, leo)
    want = {1: ("$31.21 ($30 + $1.21 card fee)", 3121), 2: ("$62.11 ($60 + $2.11 card fee)", 6211)}[children]
    assert f"Your card is charged {want[0]} the day before {_head(first['starts_at'])}." in said, said
    assert "each lesson" not in said, said
    business_at((first["starts_at"] - timedelta(hours=20)).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    await run_effects(db.db, await charge_day_before(db.db))
    paid = await db.db.query("SELECT amount_cents + processing_fee_cents AS total FROM payments WHERE mode = 'off_session'")
    assert sum(p["total"] for p in paid) == want[1]


@pytest.mark.parametrize("children", [1, 2])
async def test_the_line_names_the_rest_when_one_date_is_already_charged(api: httpx.AsyncClient, database: db.Db, children: int) -> None:
    mine, noah, leo, dates = await _weekly(api)
    first, second = dates[0], dates[1]
    await _book_one(api, mine, [leo], second["id"], "card")
    await _book_card_through(api, mine, [leo, noah][:children], dates, 0)
    said = await _line(api, mine, leo)
    assert f"{_head(second['starts_at'])} is charged now ($31.21); the rest the day before each lesson." in said, said
    business_at((first["starts_at"] - timedelta(hours=20)).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    await run_effects(db.db, await charge_day_before(db.db))
    paid = await db.db.query("SELECT amount_cents + processing_fee_cents AS total FROM payments WHERE mode = 'off_session'")
    assert sum(p["total"] for p in paid) == {1: 3121, 2: 6211}[children]
