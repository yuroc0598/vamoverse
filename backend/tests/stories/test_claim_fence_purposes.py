import uuid

import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def _teacher(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    assert (await api.post("/v1/coach/payouts/connect", headers=coach)).status_code == 200
    assert (await api.post("/v1/coach/payouts/refresh", headers=coach)).status_code == 200
    handle = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert handle.status_code == 200, handle.text[:200]
    return teacher


async def _standalone(api: httpx.AsyncClient, teacher: dict) -> tuple[dict, str]:
    del api
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card", "venmo"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    person = await world.player("Pat Parent")
    made = await world.booked(person, session["id"], method="venmo")
    return person, made["booking"]["id"]


async def _order_pair(api: httpx.AsyncClient, teacher: dict) -> tuple[dict, str, list[str]]:
    del api
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["card", "venmo"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    person = await world.player("Parent Person")
    junior = await world.junior(person, "Junior Person", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [junior["id"]])
    mine = {"id": await people.player_id(person["userId"])}
    made = await world.booked(person, session["id"], method="venmo", playerIds=[mine["id"], junior["id"]])
    ids = [b["id"] for b in made["bookings"]]
    return person, made["order"]["id"], ids


async def _seed(
    booking_id: str,
    purpose: str = "booking",
    amount: int = 4000,
    order_id: str | None = None,
    status: str = "pending",
    mode: str = "checkout",
    session: str | None = None,
    lead: str | None = None,
) -> str:
    [b] = await _db.db.query('SELECT provider_id AS "providerId", booked_by_user_id AS payer FROM bookings WHERE id = $1', [booking_id])
    pid = f"pay_{uuid.uuid4().hex[:12]}"
    await _db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, package_purchase_id, amount_cents,"
        " platform_fee_cents, mode, payment_method_id, status, processor, idempotency_key, registration_id, processing_fee_cents, order_id)"
        " VALUES ($1,$2,$3,$4,$5,NULL,$6,0,$7,NULL,'pending','dev',$1,NULL,0,$8)",
        [pid, b["providerId"], b["payer"], purpose, booking_id, amount, mode, order_id],
    )
    await _db.db.query(
        "UPDATE payments SET status = $2, checkout_session_id = $3, checkout_lead_id = $4 WHERE id = $1",
        [pid, status, session or f"cs_{uuid.uuid4().hex[:8]}", lead],
    )
    return pid


async def _sent_at(booking_id: str) -> bool:
    [row] = await _db.db.query("SELECT sent_at IS NOT NULL AS sent FROM bookings WHERE id = $1", [booking_id])
    return bool(row["sent"])


async def _statuses(booking_ids: list[str]) -> list[str]:
    rows = await _db.db.query("SELECT status FROM payments WHERE booking_id = ANY($1) ORDER BY created_at, id", [booking_ids])
    return [r["status"] for r in rows]


@pytest.mark.parametrize("purpose", ["booking", "late_cancel_fee", "no_show_fee"])
async def test_pending_charge_purposes_refuse_at_any_amount(api: httpx.AsyncClient, purpose: str) -> None:
    person, bid = await _standalone(api, await _teacher(api))
    await _seed(bid, purpose=purpose, amount=1234)
    before = await _statuses([bid])
    denied = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    assert refusal(denied) == (409, "conflict", "card_checkout_pending"), denied.text[:200]
    assert await _sent_at(bid) is False
    assert await _statuses([bid]) == before


@pytest.mark.parametrize(
    "purpose,mode,status",
    [("card_setup", "checkout", "pending"), ("booking", "off_session", "pending"), ("booking", "checkout", "canceled")],
)
async def test_non_charge_rows_do_not_block(api: httpx.AsyncClient, purpose: str, mode: str, status: str) -> None:
    person, bid = await _standalone(api, await _teacher(api))
    await _seed(bid, purpose=purpose, mode=mode, status=status)
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    assert await _sent_at(bid) is True


async def test_existing_claim_and_nothing_owed_come_first(api: httpx.AsyncClient) -> None:
    teacher = await _teacher(api)
    person, bid = await _standalone(api, teacher)
    mine = await on_the_phone(person)
    first = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=mine, json={"method": "venmo"})
    assert first.status_code == 200, first.text[:200]
    [row] = await _db.db.query("SELECT sent_at FROM bookings WHERE id = $1", [bid])
    await _seed(bid)
    again = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=mine, json={"method": "venmo"})
    assert again.status_code == 200, again.text[:200]
    [same] = await _db.db.query("SELECT sent_at FROM bookings WHERE id = $1", [bid])
    assert same["sent_at"] == row["sent_at"]
    teacher2 = await _teacher(api)
    person2, bid2 = await _standalone(api, teacher2)
    paid = await api.post(f"/v1/coach/bookings/{bid2}/mark-paid", headers=await on_the_phone(teacher2), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:200]
    await _seed(bid2)
    denied = await api.post(f"/v1/bookings/{bid2}/mark-sent", headers=await on_the_phone(person2), json={"method": "venmo"})
    assert refusal(denied) == (409, "conflict", "nothing_owed"), denied.text[:200]


async def test_pending_sibling_refuses_and_stays(api: httpx.AsyncClient) -> None:
    person, oid, ids = await _order_pair(api, await _teacher(api))
    await _seed(ids[1], order_id=oid)
    before = await _statuses(ids)
    denied = await api.post(f"/v1/bookings/{ids[0]}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    assert refusal(denied) == (409, "conflict", "card_checkout_pending"), denied.text[:200]
    assert await _statuses(ids) == before
    whole = await api.post(f"/v1/orders/{oid}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    assert refusal(whole) == (409, "conflict", "card_checkout_pending"), whole.text[:200]
    assert await _sent_at(ids[0]) is False
    assert await _sent_at(ids[1]) is False


async def test_setup_sibling_passes_but_is_swept(api: httpx.AsyncClient) -> None:
    person, oid, ids = await _order_pair(api, await _teacher(api))
    await _seed(ids[1], purpose="card_setup", order_id=oid)
    sent = await api.post(f"/v1/bookings/{ids[0]}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    assert await _sent_at(ids[0]) is True
    assert await _statuses(ids) == ["canceled"]


async def test_shared_lead_refuses_both_members_and_the_order(api: httpx.AsyncClient) -> None:
    person, oid, ids = await _order_pair(api, await _teacher(api))
    mine = await on_the_phone(person)
    lead = await _seed(ids[0], order_id=oid)
    await _db.db.query("UPDATE payments SET checkout_lead_id = id WHERE id = $1", [lead])
    await _seed(ids[1], order_id=oid, status="canceled", session=None, lead=lead)
    before = await _statuses(ids)
    for bid in ids:
        denied = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=mine, json={"method": "venmo"})
        assert refusal(denied) == (409, "conflict", "card_checkout_pending"), denied.text[:200]
    whole = await api.post(f"/v1/orders/{oid}/mark-sent", headers=mine, json={"method": "venmo"})
    assert refusal(whole) == (409, "conflict", "card_checkout_pending"), whole.text[:200]
    assert await _statuses(ids) == before


async def test_cancel_sweeps_the_whole_order_and_setup_rows(api: httpx.AsyncClient) -> None:
    person, oid, ids = await _order_pair(api, await _teacher(api))
    mine = await on_the_phone(person)
    lead = await _seed(ids[0], order_id=oid)
    await _db.db.query("UPDATE payments SET checkout_lead_id = id WHERE id = $1", [lead])
    await _seed(ids[1], order_id=oid, status="canceled", session=None, lead=lead)
    gone = await api.post(f"/v1/bookings/{ids[1]}/cancel", headers=mine, json={})
    assert gone.status_code == 200, gone.text[:200]
    assert await _statuses(ids) == ["canceled", "canceled"]
    person2, bid2 = await _standalone(api, await _teacher(api))
    await _seed(bid2, purpose="card_setup")
    gone2 = await api.post(f"/v1/bookings/{bid2}/cancel", headers=await on_the_phone(person2), json={})
    assert gone2.status_code == 200, gone2.text[:200]
    assert await _statuses([bid2]) == ["canceled"]


async def test_camp_registration_ignores_event_checkout(api: httpx.AsyncClient) -> None:
    teacher = await _teacher(api)
    event = await world.camp(teacher, methods=["card", "venmo"], options=[{"label": "Whole camp", "priceCents": 24000}])
    person = await world.player("Camper Parent")
    reg = await world.registered(person, event, method="venmo")
    rid = reg["registration"]["id"]
    [r] = await _db.db.query('SELECT provider_id AS "providerId", booked_by_user_id AS payer FROM event_registrations WHERE id = $1', [rid])
    pid = f"pay_{uuid.uuid4().hex[:12]}"
    await _db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, package_purchase_id, amount_cents,"
        " platform_fee_cents, mode, payment_method_id, status, processor, idempotency_key, registration_id, processing_fee_cents, order_id)"
        " VALUES ($1,$2,$3,'event',NULL,NULL,24000,0,'checkout',NULL,'pending','dev',$1,$4,0,NULL)",
        [pid, r["providerId"], r["payer"], rid],
    )
    sent = await api.post(f"/v1/registrations/{rid}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]


async def test_empty_order_answers_nothing_owed(api: httpx.AsyncClient) -> None:
    teacher = await _teacher(api)
    person = await world.player("Lonely Parent")
    oid = f"ord_{uuid.uuid4().hex[:12]}"
    await _db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id, pay_method) VALUES ($1,$2,$3,'booking',$4,NULL)",
        [oid, person["userId"], teacher["providerId"], f"req_{uuid.uuid4().hex[:8]}"],
    )
    denied = await api.post(f"/v1/orders/{oid}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    assert refusal(denied) == (409, "conflict", "nothing_owed"), denied.text[:200]
