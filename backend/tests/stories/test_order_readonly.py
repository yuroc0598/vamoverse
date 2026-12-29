from datetime import UTC, datetime, timedelta

import httpx

from app.core import db as _db
from app.domains.payments.service.order_status_logic import _can_remind_now, _method_change_options, actions_of, destination_of
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed

TABLES = [
    "bookings",
    "event_registrations",
    "orders",
    "payments",
    "payment_refunds",
    "outside_receipts",
    "refunds_due",
    "claim_checks",
    "notifications",
    "payment_reminders",
]


async def _setup(api: httpx.AsyncClient) -> dict:
    teacher = await money.coach()
    await _db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_ord1', charges_enabled = true, payouts_enabled = true WHERE id = $1", [teacher["providerId"]]
    )
    dave = await world.player("Dave Kim")
    [mine_id] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [dave["userId"]])
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [mine_id["id"]])
    kid = await world.junior(dave, "Mia Kim", world.now_utc().year - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    leo = await world.junior(dave, "Leo Kim", world.now_utc().year - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [leo["id"]])
    group = await world.lesson(teacher, title="Junior Clinic", kind="group", capacity=4, priceCents=4000, methods=["card", "venmo"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    return {"teacher": teacher, "dave": dave, "mine": mine_id["id"], "kid": kid["id"], "leo": leo["id"], "session": session["id"]}


async def _book(api: httpx.AsyncClient, who: dict, session: str, players: list, method: str = "venmo") -> dict:
    made = await api.post("/v1/bookings", headers=keyed(await on_the_phone(who)), json={"sessionId": session, "playerIds": players, "method": method})
    assert made.status_code == 201, made.text[:200]
    return made.json()


async def _snapshot() -> str:
    parts = []
    for table in TABLES:
        parts.append(await _db.db.query(f"SELECT * FROM {table} ORDER BY {table}::text"))
    return str(parts)


async def _pending(api: httpx.AsyncClient, who: dict) -> list:
    return (await money.read(api, who))["pending"]


async def test_reading_status_writes_nothing(api: httpx.AsyncClient) -> None:
    made = await _setup(api)
    dave = made["dave"]
    mine = keyed(await on_the_phone(dave))
    booked = await _book(api, dave, made["session"], [made["mine"]])
    booking_id = booked["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=mine, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    before = await _snapshot()
    detail = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
    assert detail.status_code == 200
    found = await api.get("/v1/calendar", headers=mine, params={"from": world.in_days(3), "to": world.in_days(5), "timezone": "America/Los_Angeles"})
    assert found.status_code == 200
    await money.read(api, dave)
    assert await _snapshot() == before


async def test_due_single_actions_and_destinations(api: httpx.AsyncClient) -> None:
    made = await _setup(api)
    booked = await _book(api, made["dave"], made["session"], [made["mine"]])
    booking_id = booked["booking"]["id"]
    [payer] = await _pending(api, made["dave"])
    assert payer["kind"] == "booking"
    assert [a["key"] for a in payer["actions"]] == ["pay", "iPaid"]
    assert payer["destination"] == {"kind": "lesson", "path": f"/b/{booking_id}"}
    [coach] = await _pending(api, made["teacher"])
    assert [a["key"] for a in coach["actions"]] == ["gotIt", "remind"]
    [session] = await _db.db.query("SELECT id FROM sessions WHERE id = $1", [made["session"]])
    assert coach["destination"] == {"kind": "lesson", "path": f"/sessions/{session['id']}"}


async def test_whole_order_payer_actions(api: httpx.AsyncClient) -> None:
    made = await _setup(api)
    booked = await _book(api, made["dave"], made["session"], [made["mine"], made["kid"]])
    assert booked["bookings"][0]["orderId"] is not None
    [payer] = await _pending(api, made["dave"])
    assert payer["kind"] == "order"
    assert [a["key"] for a in payer["actions"]] == ["pay", "iPaid"]
    assert payer["destination"] == {"kind": "lesson", "path": f"/b/{booked['bookings'][0]['id']}"}
    [coach] = await _pending(api, made["teacher"])
    assert [a["key"] for a in coach["actions"]] == ["gotIt", "remind"]
    assert coach["destination"] == {"kind": "lesson", "path": f"/sessions/{made['session']}"}
    mine = keyed(await on_the_phone(made["dave"]))
    sent = await api.post(f"/v1/orders/{booked['bookings'][0]['orderId']}/mark-sent", headers=mine, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    [whole_sent] = await _pending(api, made["dave"])
    assert [a["key"] for a in whole_sent["actions"]] == []
    [coach_sent] = await _pending(api, made["teacher"])
    assert [a["key"] for a in coach_sent["actions"]] == ["gotIt", "remind"]
    assert coach_sent["destination"] == {"kind": "lesson", "path": f"/sessions/{made['session']}"}


def _m(**over) -> dict:
    base = {
        "kind": "booking",
        "id": "bkg_x",
        "orderId": None,
        "role": "pay",
        "state": "due",
        "method": "cash",
        "cardTiming": None,
        "baseCents": 4000,
        "priceCents": 4000,
        "feeShareCents": None,
        "sentCents": None,
        "sentMethod": None,
        "heldCents": 0,
        "person": "Alex",
        "personFull": "Alex Rivera",
        "counterpartUserId": "usr_x",
        "username": None,
        "showUsername": False,
        "playerId": "ply_x",
        "player": "Mia",
        "title": "Clinic",
        "whenText": "Wed, Dec 30",
        "firstDay": None,
        "at": "2026-12-31T02:00:00.000Z",
        "paymentStatus": "due",
        "bookingStatus": "confirmed",
        "startsAt": None,
        "endsAt": None,
        "cancelWindowHours": 24,
        "providerZone": "America/Los_Angeles",
        "eventTitle": None,
        "timezone": "America/Los_Angeles",
        "sessionId": None,
        "eventId": None,
        "orderPayer": True,
        "bookedByViewer": True,
        "early": False,
        "cardOk": False,
        "sentWays": [],
        "accepted": [],
        "playerOwes": True,
        "lastRemindedAt": None,
        "isGroup": False,
        "packCredits": None,
        "isKid": False,
        "lessonsLeft": None,
        "useBy": None,
        "campDays": None,
        "billedDays": None,
        "rowDays": None,
        "campStarts": None,
        "lastManualAt": None,
        "chargeAt": None,
    }
    base.update(over)
    return base


def test_remind_guards_status_repeat_and_cash_window() -> None:
    assert _can_remind_now(_m(state="held")) is False
    assert _can_remind_now(_m(bookingStatus="cancelled")) is False
    assert _can_remind_now(_m(baseCents=0)) is False
    assert _can_remind_now(_m(playerOwes=False)) is False
    assert _can_remind_now(_m(lastManualAt=datetime.now(UTC))) is False
    later = datetime.now(UTC) + timedelta(days=2)
    assert _can_remind_now(_m(method="venmo", startsAt=later)) is True
    assert _can_remind_now(_m(method="cash", startsAt=later)) is False
    assert _can_remind_now(_m(method="cash", startsAt=None)) is True
    assert _can_remind_now(_m(method="cash", startsAt=datetime.now(UTC) - timedelta(hours=1))) is True
    lead = _m(
        method="venmo",
        bookingStatus="waitlisted",
        accepted=["venmo", "cash"],
        sentWays=["venmo"],
        cardOk=False,
    )
    assert _method_change_options(lead, False) == []


async def test_sent_booking_actions(api: httpx.AsyncClient) -> None:
    made = await _setup(api)
    booked = await _book(api, made["dave"], made["session"], [made["mine"]])
    booking_id = booked["booking"]["id"]
    mine = keyed(await on_the_phone(made["dave"]))
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=mine, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    [payer] = await _pending(api, made["dave"])
    assert [a["key"] for a in payer["actions"]] == []
    [coach] = await _pending(api, made["teacher"])
    assert [a["key"] for a in coach["actions"]] == ["gotIt", "remind"]
    assert coach["destination"] == {"kind": "lesson", "path": f"/sessions/{made['session']}"}


async def test_change_method_offered_when_method_dropped(api: httpx.AsyncClient) -> None:
    made = await _setup(api)
    await _book(api, made["dave"], made["session"], [made["mine"]])
    await _db.db.query(
        "UPDATE offerings SET pay_methods = ARRAY['cash'], card_timing = NULL WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [made["session"]]
    )
    [payer] = await _pending(api, made["dave"])
    assert [a["key"] for a in payer["actions"]] == ["pay", "changeMethod"]


async def test_coach_remind_follows_window(api: httpx.AsyncClient) -> None:
    made = await _setup(api)
    await _book(api, made["dave"], made["session"], [made["mine"]])
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1", [made["session"]])
    [coach] = await _pending(api, made["teacher"])
    assert "remind" in [a["key"] for a in coach["actions"]]


async def test_failed_pay_later_order_members_carry_no_actions(api: httpx.AsyncClient) -> None:
    made = await _setup(api)
    booked = await _book(api, made["dave"], made["session"], [made["mine"], made["kid"]], method="card")
    assert booked["bookings"][0]["orderId"] is not None
    bids = [b["id"] for b in booked["bookings"]]
    await _db.db.query(
        "UPDATE bookings SET card_timing = 'after_session', status = 'confirmed', payment_status = 'failed', charge_failed_at = now() "
        "WHERE id = ANY($1::text[])",
        [bids],
    )
    rows = await _pending(api, made["dave"])
    assert len(rows) == 2
    assert all(r["kind"] == "booking" for r in rows)
    assert all([a["key"] for a in r["actions"]] == [] for r in rows)
    assert all(r["destination"] is None for r in rows)


async def test_pending_purchase_buyer_has_no_actions(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await api.patch("/v1/coach/pay-methods", headers=keyed(await on_the_phone(teacher)), json={"venmoHandle": "alex-tennis", "takesCash": True})
    made = await api.post(
        "/v1/coach/packages",
        headers=keyed(await on_the_phone(teacher)),
        json={"name": "Ten pack", "credits": 10, "priceCents": 8000, "kinds": ["private"], "durationMinutes": 60},
    )
    assert made.status_code == 201, made.text[:200]
    maya = await world.player("Maya Kim")
    bought = await api.post(f"/v1/packages/{made.json()['id']}/purchases", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert bought.status_code == 201, bought.text[:200]
    [row] = await _pending(api, maya)
    assert row["kind"] == "purchase"
    assert [a["key"] for a in row["actions"]] == []
    assert row["destination"] is None


async def test_unconfined_destination_directly() -> None:

    stray = {"kind": "booking", "state": "due", "orderId": "ord_x", "role": "pay", "id": "bkg_x"}
    assert await destination_of(_db.db, [stray], False, 2) is None
    assert await destination_of(_db.db, [{**stray, "orderId": None}], False, 0) == {"kind": "lesson", "path": "/b/bkg_x"}


def test_unconfined_and_purchase_branches_directly() -> None:
    stray = _m(
        orderId="ord_x",
        method="cash",
        sentWays=["venmo"],
        accepted=["venmo"],
    )
    assert actions_of([stray], False, 2, False, False, 4000) == []
    assert actions_of([stray], False, 0, False, False, 4000) == []
    assert [a["key"] for a in actions_of([_m(orderId=None, method="cash", sentWays=["venmo"], accepted=["venmo"])], False, 0, False, False, 4000)] == [
        "pay",
        "iPaid",
        "changeMethod",
    ]
    whole_receive = _m(
        orderId="ord_x",
        role="receive",
        method="venmo",
        sentWays=["venmo"],
        accepted=["venmo"],
        cardOk=True,
        sentMethod=None,
    )
    assert actions_of([whole_receive], True, 2, False, True, 4000) == []
    buyer = _m(kind="purchase", role="pay", id="pkp_x", player="Maya", title="Ten pack", baseCents=8000, sentCents=None)
    assert actions_of([buyer], False, 0, False, False, 8000) == []
    receiver = _m(kind="purchase", role="receive", id="pkp_x", player="Maya", title="Ten pack", baseCents=8000, sentCents=None, method="venmo")
    assert [a["key"] for a in actions_of([receiver], False, 0, False, False, 8000)] == ["gotIt", "notReceived"]
    assert actions_of([receiver], False, 0, False, False, 8000)[0]["confirm"] is not None


async def test_coach_pending_purchase_offers_got_it(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await api.patch("/v1/coach/pay-methods", headers=keyed(await on_the_phone(teacher)), json={"venmoHandle": "alex-tennis", "takesCash": True})
    made = await api.post(
        "/v1/coach/packages",
        headers=keyed(await on_the_phone(teacher)),
        json={"name": "Ten pack", "credits": 10, "priceCents": 8000, "kinds": ["private"], "durationMinutes": 60},
    )
    maya = await world.player("Maya Kim")
    bought = await api.post(f"/v1/packages/{made.json()['id']}/purchases", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert bought.status_code == 201, bought.text[:200]
    [row] = await _pending(api, teacher)
    assert row["kind"] == "purchase"
    assert [a["key"] for a in row["actions"]] == ["gotIt", "notReceived"]
