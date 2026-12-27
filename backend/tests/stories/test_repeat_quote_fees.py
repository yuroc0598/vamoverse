from datetime import timedelta
from uuid import uuid4

import httpx

from app.core import clock, db
from app.domains.bookings.service.settling import charge_day_before
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> dict:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_rq_' || substring(md5(random()::text) from 1 for 8),"
        " charges_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _kids(person: dict, n: int) -> list[dict]:
    names = ["Noah Rep", "Leo Rep", "Max Rep"]
    out = [await world.junior(person, names[i], 2015 + i) for i in range(n)]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[k["id"] for k in out]])
    return out


async def _series(teacher: dict, price: int = 6000, timing: str | None = None) -> list[dict]:
    wish: dict = {"kind": "group", "capacity": 8, "priceCents": price, "methods": ["card"], "audience": "all"}
    if timing:
        wish["card_timing"] = timing
    lesson = await world.lesson(
        teacher,
        **wish,
        startDate=world.in_days(2),
        repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9), world.weekday_in(16)}),
        end_date=world.in_days(16),
    )
    rows = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    assert len(rows) == 3
    return rows


async def _quote(api: httpx.AsyncClient, mine: dict, session_id: str, kids: list[dict], method: str = "card") -> dict:
    quoted = await api.post(
        "/v1/quotes",
        headers=mine,
        json={"sessionId": session_id, "playerIds": [k["id"] for k in kids], "method": method, "repeat": {"untilDate": world.in_days(16)}},
    )
    assert quoted.status_code == 200, quoted.text[:300]
    return quoted.json()


def _row_sums(quote: dict) -> tuple[int, int]:
    fee = sum(d.get("feeCents") or 0 for p in quote["players"] for d in p["dates"])
    total = sum((d["priceCents"] + (d.get("feeCents") or 0)) for p in quote["players"] for d in p["dates"] if d["status"] == "book")
    return fee, total


async def _booked(api: httpx.AsyncClient, mine: dict, session_id: str, kids: list[dict]) -> list[str]:
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [k["id"] for k in kids], "method": "card", "repeat": {"untilDate": world.in_days(16)}},
    )
    assert made.status_code == 201, made.text[:300]
    return [b["id"] for b in made.json()["bookings"]]


async def _charged(api: httpx.AsyncClient, bids: list[str]) -> list[tuple[int, int]]:
    by_date = await db.db.query("SELECT b.id, s.starts_at FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = ANY($1)", [bids])
    groups: dict[object, list[str]] = {}
    for r in by_date:
        groups.setdefault(r["starts_at"], []).append(r["id"])
    for at, ids in sorted(groups.items(), key=lambda kv: str(kv[0])):
        assert not isinstance(at, str)
        clock.pin(at - timedelta(hours=1))
        try:
            await charge_day_before(db.db, ids)
        finally:
            clock.pin(None)
    pays = await db.db.query("SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = ANY($1)", [bids])
    return [(p["a"], p["f"]) for p in pays]


async def _setup_card() -> tuple[dict, dict, dict]:
    teacher = await _coach()
    person = await world.player("Pam Rep")
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES "
        "('pm_rep_' || substring(md5(random()::text) from 1 for 8), $1, 'dev', 'visa', '4242', true)",
        [person["userId"]],
    )
    return teacher, person, await on_the_phone(person)


async def test_two_children_three_dates(api: httpx.AsyncClient) -> None:
    teacher, person, mine = await _setup_card()
    kids = await _kids(person, 2)
    dates = await _series(teacher)
    quote = await _quote(api, mine, dates[0]["id"], kids)
    assert quote["totalCents"] == 37170
    fee, rows = _row_sums(quote)
    assert (fee, rows) == (1170, 37170)
    bids = await _booked(api, mine, dates[0]["id"], kids)
    assert len(bids) == 6
    pays = await _charged(api, bids)
    assert sorted(pays) == [(6000, 195)] * 6
    assert sum(a + f for a, f in pays) == quote["totalCents"]


async def test_one_child_three_dates(api: httpx.AsyncClient) -> None:
    teacher, person, mine = await _setup_card()
    kids = await _kids(person, 1)
    dates = await _series(teacher)
    quote = await _quote(api, mine, dates[0]["id"], kids)
    assert quote["totalCents"] == 3 * 6211
    fee, rows = _row_sums(quote)
    assert (fee, rows) == (3 * 211, 3 * 6211)
    bids = await _booked(api, mine, dates[0]["id"], kids)
    pays = await _charged(api, bids)
    assert sorted(pays) == [(6000, 211)] * 3
    assert sum(a + f for a, f in pays) == quote["totalCents"]


async def test_three_children_three_dates(api: httpx.AsyncClient) -> None:
    teacher, person, mine = await _setup_card()
    kids = await _kids(person, 3)
    dates = await _series(teacher)
    quote = await _quote(api, mine, dates[0]["id"], kids)
    _fee, rows = _row_sums(quote)
    assert rows == quote["totalCents"]
    bids = await _booked(api, mine, dates[0]["id"], kids)
    assert len(bids) == 9
    pays = await _charged(api, bids)
    assert sum(a + f for a, f in pays) == quote["totalCents"]


async def test_one_child_already_booked_one_date(api: httpx.AsyncClient) -> None:
    teacher, person, mine = await _setup_card()
    kids = await _kids(person, 2)
    dates = await _series(teacher)
    single = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": dates[0]["id"], "playerIds": [kids[0]["id"]], "method": "card"}
    )
    assert single.status_code == 201, single.text[:300]
    quote = await _quote(api, mine, dates[0]["id"], kids)
    _fee, rows = _row_sums(quote)
    assert rows == quote["totalCents"]
    assert quote["totalCents"] == 6211 + 2 * 12390
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": dates[1]["id"], "playerIds": [k["id"] for k in kids], "method": "card", "repeat": {"untilDate": world.in_days(16)}},
    )
    assert made.status_code == 201, made.text[:300]
    bids = [b["id"] for b in made.json()["bookings"]]
    assert len(bids) == 4
    [solo] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [dates[0]["id"], kids[0]["id"]])
    pays = await _charged(api, [solo["id"], *bids])
    assert sum(a + f for a, f in pays) == quote["totalCents"]


async def test_one_date_waitlisted(api: httpx.AsyncClient) -> None:
    teacher, person, mine = await _setup_card()
    kids = await _kids(person, 2)
    dates = await _series(teacher)
    await db.db.query("UPDATE sessions SET capacity = 1 WHERE id = $1", [dates[2]["id"]])
    filler = await world.player("Filler Full")
    fkid = await world.junior(filler, "Full Kid", 2014)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [fkid["id"]])
    fill = await api.post(
        "/v1/bookings",
        headers={**await on_the_phone(filler), "Idempotency-Key": uuid4().hex},
        json={"sessionId": dates[2]["id"], "playerIds": [fkid["id"]], "method": "card"},
    )
    assert fill.status_code == 201, fill.text[:300]
    quote = await _quote(api, mine, dates[0]["id"], kids)
    _fee, rows = _row_sums(quote)
    assert rows == quote["totalCents"]
    assert quote["totalCents"] == 2 * 12390
    bids = await _booked(api, mine, dates[0]["id"], kids)
    assert len(bids) == 4
    pays = await _charged(api, bids)
    assert sum(a + f for a, f in pays) == quote["totalCents"]


async def test_different_prices_per_date(api: httpx.AsyncClient) -> None:
    teacher, person, mine = await _setup_card()
    kids = await _kids(person, 2)
    dates = await _series(teacher)
    await db.db.query("UPDATE sessions SET price_cents = 9000 WHERE id = $1", [dates[1]["id"]])
    quote = await _quote(api, mine, dates[0]["id"], kids)
    _fee, rows = _row_sums(quote)
    assert rows == quote["totalCents"]
    bids = await _booked(api, mine, dates[0]["id"], kids)
    assert len(bids) == 6
    pays = await _charged(api, bids)
    assert sum(a + f for a, f in pays) == quote["totalCents"]


async def test_repeat_quote_timings(api: httpx.AsyncClient) -> None:
    for timing in ("at_booking", "day_before"):
        teacher = await _coach()
        person = await world.player(f"Pam {timing}")
        await db.db.query(
            "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ($1, $2, 'dev', 'visa', '4242', true)",
            [f"pm_{timing}", person["userId"]],
        )
        mine = await on_the_phone(person)
        kids = await _kids(person, 2)
        dates = await _series(teacher, timing=timing)
        quote = await _quote(api, mine, dates[0]["id"], kids)
        fee, rows = _row_sums(quote)
        assert (fee, rows, quote["totalCents"]) == (1170, 37170, 37170)


async def test_repeat_quote_no_card_no_fee(api: httpx.AsyncClient) -> None:
    for method in ("venmo", "zelle", "cash"):
        teacher = await _coach()
        await db.db.query("UPDATE providers SET venmo_handle = 'coachv', zelle_contact = 'c@c.c' WHERE id = $1", [teacher["providerId"]])
        person = await world.player(f"Pam {method}")
        mine = await on_the_phone(person)
        kids = await _kids(person, 2)
        lesson = await world.lesson(
            teacher,
            kind="group",
            capacity=8,
            priceCents=6000,
            methods=["card", "venmo", "zelle", "cash"],
            audience="all",
            startDate=world.in_days(2),
            repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9), world.weekday_in(16)}),
            end_date=world.in_days(16),
        )
        [s0] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
        quote = await _quote(api, mine, s0["id"], kids, method)
        assert quote["totalCents"] == 36000
        fee, rows = _row_sums(quote)
        assert (fee, rows) == (0, 36000)
