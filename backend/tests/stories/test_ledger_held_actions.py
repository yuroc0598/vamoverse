import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people


async def _snapshot() -> str:
    tables = ["bookings", "event_registrations", "orders", "payments", "outside_receipts", "refunds_due", "claim_checks", "notifications", "payment_reminders"]
    parts = []
    for table in tables:
        parts.append(await _db.db.query(f"SELECT * FROM {table} ORDER BY {table}::text"))
    return str(parts)


async def _held_lesson(api: httpx.AsyncClient, teacher: dict) -> dict:
    await people.connect_card(api, teacher)
    return await money.lesson(teacher, methods=["card", "venmo"], cardTiming="at_booking")


async def test_single_held_camp_registration_actions(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await people.connect_card(api, teacher)
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    event = await world.camp(
        teacher,
        title="Winter Camp",
        audience="juniors",
        ageMin=8,
        ageMax=14,
        capacity=10,
        methods=["card", "venmo"],
        options=[{"label": "All three days", "priceCents": 24000}],
    )
    signed = await api.post(
        f"/v1/events/{event['event']['id']}/registrations",
        headers=await on_the_phone(parent),
        json={
            "optionId": event["options"][0]["id"],
            "playerId": kid["id"],
            "entries": [{"playerId": kid["id"], "optionId": event["options"][0]["id"]}],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    rid = signed.json()["registration"]["id"]
    [row] = (await money.read(api, parent))["pending"]
    assert [(a["key"], a["request"]["path"]) for a in row["actions"]] == [
        ("checkout", f"/v1/registrations/{rid}/checkout"),
        ("letGo", f"/v1/registrations/{rid}/release-checkout"),
    ]
    opened = await api.post(f"/v1/registrations/{rid}/checkout", headers=await on_the_phone(parent), json={})
    assert opened.status_code == 200, opened.text[:200]
    assert isinstance(opened.json()["checkoutUrl"], str)
    released = await api.post(f"/v1/registrations/{rid}/release-checkout", headers=await on_the_phone(parent), json={})
    assert released.status_code == 200, released.text[:200]
    [status] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [rid])
    assert status["status"] == "expired"


async def test_guardian_without_booking_gets_pay_but_no_release(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await _held_lesson(api, teacher)
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="card")
    bid = made["booking"]["id"]
    eve = await world.player("Eve Kim")
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [bid, eve["userId"]])
    [row] = (await money.read(api, parent))["pending"]
    assert [a["key"] for a in row["actions"]] == ["checkout"]
    before = await _snapshot()
    denied = await api.post(f"/v1/bookings/{bid}/release-checkout", headers=await on_the_phone(parent), json={})
    assert denied.status_code == 404, denied.text[:200]
    assert (await _snapshot()) == before
    opened = await api.post(f"/v1/bookings/{bid}/checkout", headers=await on_the_phone(parent), json={})
    assert opened.status_code == 200, opened.text[:200]
    assert isinstance(opened.json()["checkoutUrl"], str)


async def test_held_order_has_no_action_but_let_go_expires_all(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    await people.connect_card(api, teacher)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], cardTiming="at_booking", audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"], leo["id"]], method="card")
    rows = (await money.read(api, parent))["pending"]
    assert len(rows) == 1
    assert rows[0]["kind"] == "order" and rows[0]["actions"] == [] and rows[0]["destination"] is None
    released = await api.post(f"/v1/bookings/{made['bookings'][0]['id']}/release-checkout", headers=await on_the_phone(parent), json={})
    assert released.status_code == 200, released.text[:200]
    statuses = await _db.db.query("SELECT status FROM bookings WHERE order_id = $1", [made["order"]["id"]])
    assert [s["status"] for s in statuses] == ["expired", "expired"]


async def test_partly_cancelled_held_order_stays_actionless(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    await people.connect_card(api, teacher)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], cardTiming="at_booking", audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"], leo["id"]], method="card")
    await _db.db.query("UPDATE bookings SET status = 'cancelled', hold_expires_at = NULL WHERE id = $1", [made["bookings"][1]["id"]])
    rows = (await money.read(api, parent))["pending"]
    assert len(rows) == 1
    assert rows[0]["actions"] == []
