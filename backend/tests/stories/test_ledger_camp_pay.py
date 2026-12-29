import httpx

from app.core import db as _db
from app.domains.payments.service.camp_day_text import camp_days_text
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money, people


async def _camp(teacher: dict, methods: list[str] | None = None) -> dict:
    if methods is None:
        methods = ["venmo"]
    return await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="juniors",
        ageMin=8,
        ageMax=14,
        capacity=10,
        methods=methods,
        options=[{"label": "All three days", "priceCents": 24000}],
    )


async def _register(api: httpx.AsyncClient, person: dict, event: dict, players: list[str], method: str) -> dict:
    signed = await api.post(
        f"/v1/events/{event['event']['id']}/registrations",
        headers=await on_the_phone(person),
        json={
            "optionId": event["options"][0]["id"],
            "playerId": players[0],
            "entries": [{"playerId": pid, "optionId": event["options"][0]["id"]} for pid in players],
            "photoConsent": True,
            "method": method,
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    return signed.json()


async def test_camp_registration_actions_and_pages(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    event = await _camp(teacher)
    signed = await _register(api, parent, event, [kid["id"]], "venmo")
    rid = signed["registration"]["id"]
    [day] = await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event["event"]["id"]])
    mine = (await money.read(api, parent))["pending"]
    assert len(mine) == 1
    assert mine[0]["kind"] == "registration" and mine[0]["ref"] == rid
    assert mine[0]["destination"] == {"kind": "event", "path": f"/r/{rid}"}
    assert [(a["key"], a["request"]["path"]) for a in mine[0]["actions"]] == [
        ("pay", f"/v1/registrations/{rid}/pay-balance"),
        ("iPaid", f"/v1/registrations/{rid}/mark-sent"),
    ]
    assert mine[0]["actions"][1]["methods"] == ["venmo"]
    theirs = (await money.read(api, teacher))["pending"]
    assert theirs[0]["destination"] == {"kind": "event", "path": f"/events/{event['event']['id']}/days/{day['id']}"}
    assert [(a["key"], a["request"]["path"]) for a in theirs[0]["actions"]] == [
        ("gotIt", f"/v1/host/registrations/{rid}/mark-paid"),
        ("remind", "/v1/coach/money/reminders"),
    ]
    assert theirs[0]["actions"][0]["methods"] == ["venmo"]
    assert theirs[0]["actions"][0]["defaultMethod"] == "venmo"
    assert "Noah" in (theirs[0]["actions"][0]["confirm"] or "")


async def test_camp_confirm_rechecks_the_total(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    event = await _camp(teacher)
    signed = await _register(api, parent, event, [noah["id"], leo["id"]], "venmo")
    order_id = signed["order"]["id"]
    shown = (await money.read(api, teacher))["pending"]
    assert shown[0]["amountCents"] == 48000
    old = {"method": "venmo", "ledgerSnapshot": shown[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]}
    await _db.db.query("UPDATE event_registrations SET balance_due_cents = 21000 WHERE id = $1", [signed["registrations"][1]["id"]])
    assert refusal(await api.post(f"/v1/orders/{order_id}/mark-paid", headers=await on_the_phone(teacher), json=old))[0:3] == (
        409,
        "conflict",
        "order_payment_changed",
    )
    fresh = (await money.read(api, teacher))["pending"]
    assert fresh[0]["amountCents"] == 45000
    done = await api.post(
        f"/v1/orders/{order_id}/mark-paid",
        headers=await on_the_phone(teacher),
        json={**old, "ledgerSnapshot": fresh[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]},
    )
    assert done.status_code == 200, done.text[:200]
    assert (await money.read(api, teacher))["pending"] == []
    rows = await money.completed(api, teacher)
    assert [(row["ref"], row["amountCents"]) for row in rows if row["ref"] == order_id] == [(order_id, 45000)]


async def test_camp_order_coach_actions_and_pages(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    event = await _camp(teacher)
    signed = await _register(api, parent, event, [noah["id"], leo["id"]], "venmo")
    order_id = signed["order"]["id"]
    [day] = await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event["event"]["id"]])
    mine = (await money.read(api, parent))["pending"]
    assert mine[0]["kind"] == "order" and mine[0]["ref"] == order_id
    assert mine[0]["destination"] == {"kind": "event", "path": f"/r/{signed['registrations'][0]['id']}"}
    assert [(a["key"], a["request"]["path"]) for a in mine[0]["actions"]] == [
        ("pay", f"/v1/orders/{order_id}/pay-by-card"),
        ("iPaid", f"/v1/orders/{order_id}/mark-sent"),
    ]
    theirs = (await money.read(api, teacher))["pending"]
    assert theirs[0]["destination"] == {"kind": "event", "path": f"/events/{event['event']['id']}/days/{day['id']}"}
    assert [a["key"] for a in theirs[0]["actions"]] == ["gotIt", "remind"]
    assert len(theirs[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]) == 64
    reminded = await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"orderId": order_id})
    assert reminded.status_code == 200, reminded.text[:200]
    listed = await api.get(f"/v1/host/events/{event['event']['id']}/registrations", headers=await on_the_phone(teacher))
    assert listed.status_code == 200, listed.text[:200]
    assert signed["registrations"][0]["id"] in listed.text and signed["registrations"][1]["id"] in listed.text
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    got = (await money.read(api, teacher))["pending"][0]["actions"][0]
    assert got["key"] == "gotIt"
    detail = (await api.get(f"/v1/host/events/{event['event']['id']}", headers=await on_the_phone(teacher))).json()
    zone = detail["event"]["timezone"]
    days = [d["startsAt"] for d in detail["days"] if d["status"] == "scheduled"]
    assert got["confirm"] == (f"Received $480 from Pat by Venmo for Winter Junior Camp (Noah and Leo), {camp_days_text(days, zone, days)}?")
    assert len(got["request"]["body"]["ledgerSnapshot"]) == 64


async def test_pay_later_order_rows_carry_no_action(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await people.connect_card(api, teacher)
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], cardTiming="after_session", audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"], leo["id"]], method="card")
    await _db.db.query(
        "UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE order_id = $1", [made["order"]["id"]]
    )
    rows = (await money.read(api, parent))["pending"]
    assert len(rows) == 2
    for row in rows:
        assert row["kind"] == "booking" and row["actions"] == [] and row["destination"] is None


async def test_held_order_has_no_action_single_held_booking_has_both(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await people.connect_card(api, teacher)
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], cardTiming="at_booking", audience="all")
    await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"], leo["id"]], method="card")
    rows = (await money.read(api, parent))["pending"]
    assert len(rows) == 1
    assert rows[0]["kind"] == "order" and rows[0]["actions"] == [] and rows[0]["destination"] is None
    solo = await money.lesson(
        teacher, kind="private", capacity=1, priceCents=9000, methods=["card"], cardTiming="at_booking", audience="all", startDate=world.in_days(6)
    )
    single = await people.book(api, parent, solo["session"]["id"], playerIds=[noah["id"]], method="card")
    held = next(row for row in (await money.read(api, parent))["pending"] if row["kind"] == "booking")
    assert held["destination"] is None
    assert [(a["key"], a["request"]["path"]) for a in held["actions"]] == [
        ("checkout", f"/v1/bookings/{single['booking']['id']}/checkout"),
        ("letGo", f"/v1/bookings/{single['booking']['id']}/release-checkout"),
    ]


async def test_failed_card_order_try_again_and_pay_balance_widens(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await people.connect_card(api, teacher)
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card", "venmo"], cardTiming="at_booking", audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"], leo["id"]], method="card")
    await _db.db.query("UPDATE payments SET status = 'canceled' WHERE booking_id = ANY($1)", [[b["id"] for b in made["bookings"]]])
    await _db.db.query(
        "UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE order_id = $1",
        [made["order"]["id"]],
    )
    await people.started(batch["session"]["id"])
    rows = (await money.read(api, parent))["pending"]
    assert len(rows) == 1
    assert rows[0]["kind"] == "order" and rows[0]["ref"] == made["order"]["id"]
    pay = next(action for action in rows[0]["actions"] if action["key"] == "tryAgain")
    assert (pay["key"], pay["request"]["path"]) == ("tryAgain", f"/v1/orders/{made['order']['id']}/pay-by-card")
    assert not any(a["request"]["path"].endswith("/pay-balance") for a in rows[0]["actions"])
    opened = await api.post(f"/v1/bookings/{made['bookings'][0]['id']}/pay-balance", headers=await on_the_phone(parent), json={})
    assert opened.status_code == 200, opened.text[:200]
    open_ids = await _db.db.query("SELECT booking_id FROM payments WHERE status = 'pending' AND booking_id = ANY($1)", [[b["id"] for b in made["bookings"]]])
    assert {row["booking_id"] for row in open_ids} == {b["id"] for b in made["bookings"]}


async def test_standalone_failed_card_pay_opens_one_payment(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await people.connect_card(api, teacher)
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    first = await money.lesson(teacher, methods=["card", "venmo"], cardTiming="at_booking", startTime="08:00")
    second = await money.lesson(teacher, methods=["card", "venmo"], cardTiming="at_booking", startTime="10:00")
    a = await people.book(api, parent, first["session"]["id"], playerIds=[noah["id"]], method="card")
    b = await people.book(api, parent, second["session"]["id"], playerIds=[leo["id"]], method="card")
    await _db.db.query("UPDATE payments SET status = 'canceled' WHERE booking_id = ANY($1)", [[a["booking"]["id"], b["booking"]["id"]]])
    await _db.db.query(
        "UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE id = ANY($1)",
        [[a["booking"]["id"], b["booking"]["id"]]],
    )
    await people.started(first["session"]["id"])
    await people.started(second["session"]["id"])
    row = money.by_ref((await money.read(api, parent))["pending"], a["booking"]["id"])
    pay = next(action for action in row["actions"] if action["key"] == "tryAgain")
    assert (pay["key"], pay["request"]["path"]) == ("tryAgain", f"/v1/bookings/{a['booking']['id']}/pay-balance")
    done = await api.post(f"/v1/bookings/{a['booking']['id']}/pay-balance", headers=await on_the_phone(parent), json={})
    assert done.status_code == 200, done.text[:200]
    assert isinstance(done.json()["checkoutUrl"], str)
    open_ids = await _db.db.query(
        "SELECT booking_id FROM payments WHERE status = 'pending' AND booking_id = ANY($1)", [[a["booking"]["id"], b["booking"]["id"]]]
    )
    assert [row["booking_id"] for row in open_ids] == [a["booking"]["id"]]
