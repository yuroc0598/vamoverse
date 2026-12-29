from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people


async def lesson(teacher: dict, **changes) -> dict:
    base = {"kind": "private", "capacity": 1, "priceCents": 9000, "methods": ["venmo"], "audience": "all", "startDate": world.in_days(4), "startTime": "09:00"}
    group = await world.lesson(teacher, **{**base, **changes})
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    return {"offering": group["offering"], "session": session}


async def read(api: httpx.AsyncClient, person: dict, **params) -> dict:
    seen = await api.get("/v1/money/ledger", headers=await on_the_phone(person), params={"timezone": "America/Los_Angeles", **params})
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


def action_keys(row: dict) -> list[str]:
    return [action["key"] for action in row.get("actions", [])]


def by_ref(rows: list[dict], ref: str) -> dict:
    return next(row for row in rows if row["ref"] == ref)


async def completed(api: httpx.AsyncClient, person: dict) -> list[dict]:
    return [row for month in (await read(api, person))["completed"] for row in month["rows"]]


async def coach(api: httpx.AsyncClient | None = None, name: str = "Alex Rivera", card: bool = False) -> dict:

    teacher, _ = await _people.coach(name)
    await _db.db.query(
        "UPDATE providers SET venmo_handle = 'alex-tennis', zelle_contact = 'alex@example.com', takes_cash = true WHERE id = $1", [teacher["providerId"]]
    )
    if card:
        assert api is not None
        await _people.connect_card(api, teacher)
    return teacher


async def lesson_order(
    api: httpx.AsyncClient, method: str = "venmo", price_cents: int = 5000, card_timing: str | None = None, credits: bool = False
) -> tuple[dict, dict, dict, str, list[str]]:

    teacher = await coach(api, card=True)
    headers = await on_the_phone(teacher)
    kwargs: dict = {"kind": "group", "title": "Clinic", "capacity": 4, "priceCents": price_cents, "methods": ["card", "venmo"], "audience": "juniors"}
    if card_timing:
        kwargs["cardTiming"] = card_timing
    if credits:
        kwargs["acceptsCredits"] = True
    group = await world.lesson(teacher, **kwargs)
    session = {"id": await _people.session_id(group["offering"]["id"])}
    dave = await world.player("Dave Kim")
    young = [await world.junior(dave, name, 2016) for name in ("Mia Kim", "Leo Kim")]
    for kid in young:
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    made = await world.booked(dave, session["id"], method=method, playerIds=[kid["id"] for kid in young])
    bids = [b["id"] for b in made["bookings"]]
    assert len(bids) == 2
    return teacher, headers, dave, made["order"]["id"], bids


async def camp_order(
    api: httpx.AsyncClient, methods: list[str] | None = None, price_cents: int = 40000, options: list[dict] | None = None
) -> tuple[dict, dict, dict, str, str, str, list[str]]:

    teacher = await coach(api, card=True)
    headers = await on_the_phone(teacher)
    made = await world.camp(
        teacher, methods=methods or ["card", "venmo"], audience="juniors", options=options or [{"label": "Whole camp", "priceCents": price_cents}]
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY price_cents DESC LIMIT 1", [event_id])
    dave = await world.player("Dave Kim")
    young = [await world.junior(dave, name, 2016) for name in ("Mia Kim", "Leo Kim")]
    for kid in young:
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    mine = await on_the_phone(dave)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in young], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    regs = signed.json()["registrations"]
    assert len(regs) == 2
    [order] = await _db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    return teacher, headers, dave, event_id, option["id"], order["id"], [r["id"] for r in regs]


async def camp_world(api: httpx.AsyncClient, methods: list[str] | None = None, two_days: bool = False) -> tuple[dict, dict, dict, str, str, str]:

    teacher = await coach(api, name="Coach Alex", card=True)
    headers = await on_the_phone(teacher)
    options: list[dict] = [{"label": "Whole camp", "priceCents": 40000}]
    if two_days:
        options.append({"label": "Two days", "priceCents": 25000, "dates": [world.in_days(10), world.in_days(11)]})
    made = await world.camp(
        teacher,
        title="Camp",
        methods=methods or ["card", "venmo"],
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=options,
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(13), "startTime": "09:00", "endTime": "12:00"},
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY price_cents DESC LIMIT 1", [event_id])
    maya = await world.player("Maya Chen")
    way = "venmo" if "venmo" in (methods or ["card", "venmo"]) else "cash"
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": await _people.player_id(maya["userId"]), "photoConsent": True, "method": way},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [reg] = signed.json()["registrations"]
    return teacher, headers, maya, event_id, option["id"], reg["id"]


async def claim_lesson(
    api: httpx.AsyncClient,
    price_cents: int = 6000,
    methods: list[str] | None = None,
    sent_cents: int | None = None,
    card_timing: str | None = None,
    method: str = "venmo",
) -> tuple[dict, dict, dict, str, str]:

    teacher = await coach(api, name="Coach Alex", card=True)
    headers = await on_the_phone(teacher)
    if methods and "zelle" in methods:
        zelle = await api.patch("/v1/coach/pay-methods", headers=headers, json={"zelleContact": "coach@example.com"})
        assert zelle.status_code == 200, zelle.text[:200]
    kwargs: dict = {"title": "Clinic", "capacity": 4, "priceCents": price_cents, "methods": methods or ["venmo"]}
    if card_timing:
        kwargs["cardTiming"] = card_timing
    group = await world.lesson(teacher, **kwargs)
    session = {"id": await _people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await _people.book(api, maya, session["id"], method=method)
    if method not in ("venmo", "zelle"):
        return teacher, headers, maya, session["id"], made["booking"]["id"]
    sent = await api.post(
        f"/v1/bookings/{made['booking']['id']}/mark-sent", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"method": method}
    )
    assert sent.status_code == 200, sent.text[:200]
    if sent_cents is not None:
        await _db.db.query("UPDATE bookings SET sent_cents = $2 WHERE id = $1", [made["booking"]["id"], sent_cents])
    return teacher, headers, maya, session["id"], made["booking"]["id"]


async def money_world() -> tuple:
    tables = ["payments", "bookings", "orders", "notifications", "claim_checks", "refunds_due", "outside_receipts", "event_registrations"]
    counts = [[(await _db.db.query(f"SELECT count(*)::int AS n FROM {t}"))[0]["n"]] for t in tables]
    sent = await _db.db.query("SELECT id FROM bookings WHERE sent_at IS NOT NULL ORDER BY id")
    rsent = await _db.db.query("SELECT id FROM event_registrations WHERE sent_at IS NOT NULL ORDER BY id")
    return (counts, [r["id"] for r in sent], [r["id"] for r in rsent])


async def notes(user_id: str, kind: str) -> list[dict]:
    return await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at, id", [user_id, kind])


async def answer_checks(api: httpx.AsyncClient, coach_headers: dict) -> int:
    rows = await _db.db.query("SELECT id FROM claim_checks WHERE answered_at IS NULL")
    for row in rows:
        done = await api.post(f"/v1/coach/money/checks/{row['id']}/answer", headers={**coach_headers, "Idempotency-Key": uuid4().hex}, json={"got": True})
        assert done.status_code == 200, done.text[:200]
    return len(rows)


async def open_pay_window(session_id: str, keep_fee: bool = False) -> None:
    fee = ", late_cancel_fee_pct = 0" if not keep_fee else ""
    await _db.db.query(f"UPDATE providers SET cancel_window_hours = 168{fee} WHERE id = (SELECT provider_id FROM sessions WHERE id = $1)", [session_id])
