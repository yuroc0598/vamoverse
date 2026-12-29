from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money as _money
from tests.stories import people as _people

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


async def _snapshot() -> str:
    return str([await _db.db.query(f"SELECT * FROM {t} ORDER BY {t}::text") for t in TABLES])


async def _lesson(api: httpx.AsyncClient, **changes) -> tuple[dict, dict, str]:
    teacher = await _money.coach(api, card=True)
    group = await world.lesson(
        teacher,
        title="Junior Clinic",
        audience="all",
        capacity=4,
        methods=["card", "venmo"],
        cardTiming="at_booking",
        priceCents=4000,
        startDate=world.in_days(4),
        **changes,
    )
    return teacher, await on_the_phone(teacher), await _people.session_id(group["offering"]["id"])


async def _family() -> tuple[dict, dict, list[dict]]:
    dave = await world.player("Dave Kim")
    young = [await world.junior(dave, name, 2016) for name in ("Noah Kim", "Leo Kim")]
    for kid in young:
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    return dave, await on_the_phone(dave), young


async def _mine(api: httpx.AsyncClient, headers: dict, scope: str = "upcoming") -> list[dict]:
    seen = await api.get("/v1/bookings", headers=headers, params={"scope": scope})
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["items"]


async def _camp(api: httpx.AsyncClient, method: str) -> tuple[str, str, list[str], dict, dict, str | None]:
    teacher = await _money.coach(api, card=True)
    _coach = await on_the_phone(teacher)
    made = await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="juniors",
        methods=["card", "venmo"],
        capacity=10,
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "All three days", "priceCents": 24000}],
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    dave = await world.player("Dave Kim")
    young = [await world.junior(dave, name, 2016) for name in ("Noah Kim", "Leo Kim")]
    for kid in young:
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    mine = await on_the_phone(dave)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in young], "photoConsent": True, "method": method},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    regs = [r["id"] for r in signed.json()["registrations"]]
    return event_id, signed.json()["order"]["id"], regs, dave, mine, signed.json().get("checkoutUrl")


async def test_two_kid_claim_rows_match_detail_and_ledger(api: httpx.AsyncClient) -> None:
    _teacher, _coach, session = await _lesson(api)
    dave, mine, young = await _family()
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [k["id"] for k in young], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    order = made.json()["order"]["id"]
    before_ids = [r["id"] for r in await _mine(api, mine)]
    assert [(r["orderStatus"] or {}).get("state") for r in await _mine(api, mine)] == ["due", "due"]
    assert (await api.post(f"/v1/orders/{order}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
    rows = await _mine(api, mine)
    assert [r["id"] for r in rows] == before_ids
    assert sorted(r["id"] for r in rows) == sorted(b["id"] for b in made.json()["bookings"])
    want = {
        "ref": order,
        "scope": "order",
        "side": "pay",
        "state": "sent",
        "held": False,
        "method": "venmo",
        "amountCents": 8000,
        "person": "Alex",
        "personFull": "Alex Rivera",
        "username": "alexrivera",
        "showUsername": False,
        "label": "You paid $80 · waiting for Alex",
        "chargeAt": None,
    }
    for row in rows:
        assert row["orderStatus"] == want
        detail = await api.get(f"/v1/bookings/{row['id']}", headers=mine)
        assert detail.json()["orderStatus"] == want
    pending = [r for r in (await _money.read(api, dave))["pending"] if r.get("ref") == order]
    assert [(r["kind"], r["label"], r["amountCents"]) for r in pending] == [("order", "You paid $80 · waiting for Alex", -8000)]
    assert all(r["priceText"] is not None and r["session"]["id"] == session and r["inviteGroup"] is None for r in rows)


async def test_mine_keeps_row_order_and_only_adds_status(api: httpx.AsyncClient) -> None:
    _teacher, _coach, _session = await _lesson(api)
    _dave, mine, young = await _family()
    teacher_rows = _teacher
    sooner_group = await world.lesson(
        teacher_rows,
        title="Junior Clinic",
        audience="all",
        capacity=4,
        methods=["card", "venmo"],
        cardTiming="at_booking",
        priceCents=4000,
        startDate=world.in_days(3),
        startTime="07:00",
    )
    later_group = await world.lesson(
        teacher_rows,
        title="Junior Clinic",
        audience="all",
        capacity=4,
        methods=["card", "venmo"],
        cardTiming="at_booking",
        priceCents=4000,
        startDate=world.in_days(8),
    )
    sooner = await _people.session_id(sooner_group["offering"]["id"])
    later = await _people.session_id(later_group["offering"]["id"])
    for session in (later, sooner):
        made = await api.post(
            "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [young[0]["id"]], "method": "venmo"}
        )
        assert made.status_code == 201, made.text[:300]
    rows = await _mine(api, mine)
    assert [r["session"]["id"] for r in rows] == [sooner, later]
    assert [k for k in rows[0] if k != "orderStatus"] == [k for k in {**rows[0], "orderStatus": None} if k != "orderStatus"]
    assert all(r["orderStatus"]["scope"] == "booking" and r["orderStatus"]["state"] == "due" and r["orderStatus"]["label"] == "To pay" for r in rows)


async def test_part_claim_rows_carry_own_status(api: httpx.AsyncClient) -> None:
    teacher, coach, session = await _lesson(api)
    _dave, mine, young = await _family()
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [k["id"] for k in young], "method": "venmo"}
    )
    booking_ids = [b["id"] for b in made.json()["bookings"]]
    assert (
        await api.post(f"/v1/bookings/{booking_ids[0]}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    rows = await _mine(api, mine)
    by_id = {r["id"]: r["orderStatus"] or {} for r in rows}
    assert by_id[booking_ids[0]]["state"] == "sent" and by_id[booking_ids[0]]["label"] == "You paid $40 · waiting for Alex"
    other = next(b for b in booking_ids if b != booking_ids[0])
    assert by_id[other]["state"] == "due" and by_id[other]["label"] == "To pay"
    solo_group = await world.lesson(
        teacher,
        title="Solo",
        kind="private",
        capacity=1,
        audience="all",
        methods=["card", "venmo"],
        cardTiming="at_booking",
        priceCents=9000,
        startDate=world.in_days(6),
    )
    solo = await _people.session_id(solo_group["offering"]["id"])
    paid = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": solo, "playerIds": [young[0]["id"]], "method": "venmo"}
    )
    paid_id = paid.json()["booking"]["id"]
    assert (
        await api.post(f"/v1/coach/bookings/{paid_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert next(r for r in await _mine(api, mine) if r["id"] == paid_id)["orderStatus"] is None
    await _people.ended(solo)
    assert next(r for r in await _mine(api, mine, scope="past") if r["id"] == paid_id)["orderStatus"] is None


async def test_held_card_row_matches_detail(api: httpx.AsyncClient) -> None:
    _teacher, _coach, _session = await _lesson(api)
    _dave, mine, young = await _family()
    teacher = _teacher
    solo_group = await world.lesson(
        teacher,
        title="Solo",
        kind="private",
        capacity=1,
        audience="all",
        methods=["card", "venmo"],
        cardTiming="at_booking",
        priceCents=9000,
        startDate=world.in_days(4),
    )
    solo = await _people.session_id(solo_group["offering"]["id"])
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": solo, "playerIds": [young[0]["id"]], "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    [row] = await _mine(api, mine)
    assert row["id"] == made.json()["booking"]["id"]
    detail = (await api.get(f"/v1/bookings/{row['id']}", headers=mine)).json()
    assert row["orderStatus"] == detail["orderStatus"]
    assert row["orderStatus"]["held"] is True and row["orderStatus"]["state"] == "due" and row["orderStatus"]["side"] == "pay"


async def test_only_payer_sees_amount(api: httpx.AsyncClient) -> None:
    _teacher, _coach, _session = await _lesson(api)
    dave = await world.player("Dave Kim")
    teacher = _teacher
    solo_group = await world.lesson(
        teacher,
        title="Solo",
        kind="private",
        capacity=1,
        audience="all",
        methods=["card", "venmo"],
        cardTiming="at_booking",
        priceCents=9000,
        startDate=world.in_days(4),
    )
    solo = await _people.session_id(solo_group["offering"]["id"])
    maya = await world.player("Maya Chen")
    maya_headers = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**maya_headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": solo, "method": "venmo"})
    booking_id = made.json()["booking"]["id"]
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [booking_id, dave["userId"]])
    dave_headers = await on_the_phone(dave)
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**dave_headers, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert [(r["orderStatus"] or {}).get("label") for r in await _mine(api, dave_headers)] == ["You paid $90 · waiting for Alex"]
    maya_rows = await _mine(api, maya_headers)
    assert [r["orderStatus"] for r in maya_rows] == [None]
    assert "9000" not in str([r["orderStatus"] for r in maya_rows])
    stranger = await world.player("Eve Stranger")
    assert await _mine(api, await on_the_phone(stranger)) == []
    assert await _mine(api, await on_the_phone(teacher)) == []


async def test_reading_mine_writes_nothing_and_claim_blocks_card(api: httpx.AsyncClient) -> None:
    _teacher, _coach, session = await _lesson(api)
    _dave, mine, young = await _family()
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [k["id"] for k in young], "method": "venmo"}
    )
    order = made.json()["order"]["id"]
    assert (await api.post(f"/v1/orders/{order}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
    before = await _snapshot()
    await _mine(api, mine)
    await _mine(api, mine, scope="past")
    assert await _snapshot() == before
    assert refusal(await api.post(f"/v1/orders/{order}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex}, json={}))[2] == "claim_pending"
    assert await _snapshot() == before


async def test_camp_claim_signups_match_detail_and_ledger(api: httpx.AsyncClient) -> None:
    _event, order, ids, dave, mine, _checkout = await _camp(api, "venmo")
    before = (await api.get("/v1/registrations", headers=mine)).json()["items"]
    assert (await api.post(f"/v1/orders/{order}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
    rows = (await api.get("/v1/registrations", headers=mine)).json()["items"]
    assert [r["id"] for r in rows] == [r["id"] for r in before]
    assert sorted(r["id"] for r in rows) == sorted(ids)
    want = {
        "ref": order,
        "scope": "order",
        "side": "pay",
        "state": "sent",
        "held": False,
        "method": "venmo",
        "amountCents": 48000,
        "person": "Alex",
        "personFull": "Alex Rivera",
        "username": "alexrivera",
        "showUsername": False,
        "label": "You paid $480 · waiting for Alex",
        "chargeAt": None,
    }
    for row in rows:
        assert row["orderStatus"] == want
        detail = await api.get(f"/v1/registrations/{row['id']}", headers=mine)
        assert detail.json()["orderStatus"] == want
        assert len(row["days"]) == 3
        assert "All three days" in row["groupLine"]
    pending = [r for r in (await _money.read(api, dave))["pending"] if r.get("ref") == order]
    assert [(r["kind"], r["label"], r["amountCents"]) for r in pending] == [("order", "You paid $480 · waiting for Alex", -48000)]
    assert [k for k in rows[0] if k != "orderStatus"] == [k for k in {**rows[0], "orderStatus": None} if k != "orderStatus"]


async def test_camp_card_paid_signups_carry_no_status(api: httpx.AsyncClient) -> None:
    _event, _order, _ids, dave, mine, checkout_url = await _camp(api, "card")
    assert checkout_url, "card registration holds a checkout"
    assert [[r["status"], (r["orderStatus"] or {}).get("held")] for r in (await api.get("/v1/registrations", headers=mine)).json()["items"]] == [
        ["held", True],
        ["held", True],
    ]
    await _people.pay_checkout(api, checkout_url)
    assert [[r["status"], r["orderStatus"]] for r in (await api.get("/v1/registrations", headers=mine)).json()["items"]] == [
        ["confirmed", None],
        ["confirmed", None],
    ]
    assert (await _money.read(api, dave))["pending"] == []


async def test_camp_part_claim_signups_carry_own_status(api: httpx.AsyncClient) -> None:
    _event, _order, ids, _dave, mine, _checkout = await _camp(api, "venmo")
    assert (
        await api.post(f"/v1/registrations/{ids[0]}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    items = (await api.get("/v1/registrations", headers=mine)).json()["items"]
    by_id = {r["id"]: r["orderStatus"] or {} for r in items}
    assert by_id[ids[0]]["state"] == "sent" and by_id[ids[0]]["label"] == "You paid $240 · waiting for Alex"
    other = next(i for i in ids if i != ids[0])
    assert by_id[other]["state"] == "due" and by_id[other]["label"] == "To pay"


async def test_camp_mine_hides_amounts_and_reading_writes_nothing(api: httpx.AsyncClient) -> None:
    _event, order, _ids, _dave, mine, _checkout = await _camp(api, "venmo")
    coach = await on_the_phone(await _money.coach(api, card=True))
    assert (await api.post(f"/v1/orders/{order}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
    before = await _snapshot()
    assert (await api.get("/v1/registrations", headers=coach)).json()["items"] == []
    stranger = await world.player("Eve Stranger")
    assert (await api.get("/v1/registrations", headers=await on_the_phone(stranger))).json()["items"] == []
    await api.get("/v1/registrations", headers=mine)
    await api.get("/v1/registrations", headers=mine, params={"scope": "past"})
    assert await _snapshot() == before
    assert refusal(await api.post(f"/v1/orders/{order}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex}, json={}))[2] == "claim_pending"
    assert await _snapshot() == before
