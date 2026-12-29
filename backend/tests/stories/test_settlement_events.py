import re

import httpx

from app.core import db as _db
from app.domains.settlement.service.settlement import apply_processor_event
from app.domains.settlement.service.simulator import describe_payment
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _card_teacher(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher = await world.coach("Alex Rivera")
    headers = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=headers, json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert provider
    done = await api.post("/api/dev/simulate", json={"action": "connect", "id": provider.group(1)})
    assert done.status_code == 200, done.text[:200]
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher, headers


async def test_camp_order_settles_every_signup_together(api: httpx.AsyncClient) -> None:
    _, headers = await _card_teacher(api)
    start = world.in_days(10)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Camp",
            "audience": "juniors",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "All days", "priceCents": 30000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"][0]["id"]
    dave, _ = await help.player("Dave Kim")
    [mia, noah] = await help.kids(dave, ("Mia Kim", "Noah Kim"), tier="green_ball")
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(dave),
        json={
            "optionId": option,
            "playerId": mia["id"],
            "entries": [{"playerId": mia["id"], "optionId": option}, {"playerId": noah["id"], "optionId": option}],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    assert len(signed.json()["registrations"]) == 2
    assert signed.json().get("checkoutUrl")
    await help.pay_checkout(api, signed.json()["checkoutUrl"])
    regs = await _db.db.query(
        "SELECT id, status, payment_status FROM event_registrations WHERE event_id = $1 AND player_id = ANY($2::text[])",
        [event_id, [mia["id"], noah["id"]]],
    )
    assert len(regs) == 2
    assert all(r["status"] == "confirmed" and r["payment_status"] == "paid" for r in regs)
    grouped = await _db.db.query(
        "SELECT count(*)::int AS n FROM payments WHERE registration_id = ANY($1::text[]) AND checkout_lead_id IS NOT NULL", [[r["id"] for r in regs]]
    )
    assert grouped[0]["n"] == 2


async def test_expired_checkout_leaves_payment_expired(api: httpx.AsyncClient) -> None:
    teacher, _headers = await _card_teacher(api)
    session = await help.series(teacher, title="Clinic", capacity=4, priceCents=4000, methods=["card"], startDate=world.in_days(3))
    maya, _ = await help.player("Maya Chen")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session, "method": "card"})
    assert booked.status_code in (200, 201), booked.text[:300]
    link = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/checkout", headers=await on_the_phone(maya), json={})
    assert link.status_code == 200, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    result = await apply_processor_event(_db.db, "evt_expire_1", {"type": "checkout.expired", "paymentId": payment}, "dev")
    assert result == "processed"
    [row] = await _db.db.query("SELECT status FROM payments WHERE id = $1", [payment])
    assert row["status"] == "canceled"
    again = await apply_processor_event(_db.db, "evt_expire_1", {"type": "checkout.expired", "paymentId": payment}, "dev")
    assert again == "duplicate"


async def test_dev_subscription_events_recorded(api: httpx.AsyncClient) -> None:
    _, _headers = await _card_teacher(api)
    [provider] = await _db.db.query("SELECT id FROM providers")
    sub = await api.post("/api/dev/simulate", json={"action": "subscribe", "id": provider["id"]})
    assert sub.status_code == 200, sub.text[:200]
    [row] = await _db.db.query("SELECT plan, plan_status FROM providers WHERE id = $1", [provider["id"]])
    assert (row["plan"], row["plan_status"]) == ("pro", "active")
    cancel = await api.post("/api/dev/simulate", json={"action": "cancel_subscription", "id": provider["id"]})
    assert cancel.status_code == 200, cancel.text[:200]
    [row] = await _db.db.query("SELECT plan, plan_status FROM providers WHERE id = $1", [provider["id"]])
    assert (row["plan"], row["plan_status"]) == ("free", "canceled")


async def test_describe_payment_states_setup_text(api: httpx.AsyncClient) -> None:

    assert await describe_payment(_db.db, "pay_missing") is None
    teacher, _headers = await _card_teacher(api)
    session = await help.series(teacher, title="Clinic", capacity=4, priceCents=4000, methods=["card"], startDate=world.in_days(3))
    maya, _ = await help.player("Maya Chen")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session, "method": "card"})
    assert booked.status_code in (200, 201), booked.text[:300]
    link = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/checkout", headers=await on_the_phone(maya), json={})
    assert link.status_code == 200, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    described = await describe_payment(_db.db, payment)
    assert described is not None
    assert described["payment"]["id"] == payment
