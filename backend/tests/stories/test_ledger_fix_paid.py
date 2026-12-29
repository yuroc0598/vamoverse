import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people


async def _snapshot() -> str:
    tables = ["bookings", "event_registrations", "orders", "payments", "outside_receipts", "refunds_due", "claim_checks", "notifications", "payment_reminders"]
    return str([await _db.db.query(f"SELECT * FROM {table} ORDER BY {table}::text") for table in tables])


async def _methods_lesson(teacher: dict, **changes) -> dict:
    base = {
        "kind": "private",
        "capacity": 1,
        "priceCents": 9000,
        "methods": ["venmo", "zelle", "cash"],
        "audience": "all",
        "startDate": world.in_days(4),
        "startTime": "09:00",
    }
    group = await world.lesson(teacher, **{**base, **changes})
    session = {"id": await people.session_id(group["offering"]["id"])}
    return {"offering": group["offering"], "session": session}


async def _summary_rows(api: httpx.AsyncClient, teacher: dict) -> list[dict]:
    seen = await api.get("/v1/coach/money/summary", headers=await on_the_phone(teacher), params={"days": 30})
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["rows"]


async def test_booking_fix_changes_only_that_booking(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    first = await _methods_lesson(teacher, startTime="08:00")
    second = await _methods_lesson(teacher, startTime="11:00")
    a = await people.book(api, parent, first["session"]["id"], playerIds=[noah["id"]], method="venmo")
    b = await people.book(api, parent, second["session"]["id"], playerIds=[leo["id"]], method="venmo")
    await people.started(first["session"]["id"])
    await people.started(second["session"]["id"])
    coach = await on_the_phone(teacher)
    for made in (a, b):
        paid = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=coach, json={"method": "cash"})
        assert paid.status_code == 200, paid.text[:200]
    rows = [row for row in await money.completed(api, teacher) if row["id"].startswith("outside:booking")]
    row = next(row for row in rows if row["ref"] == a["booking"]["id"])
    fixes = [fix for fix in (await _summary_rows(api, teacher)) if (fix.get("fix") or {}).get("target", {}).get("bookingId") == a["booking"]["id"]]
    assert len(fixes) == 1
    assert [(x["key"], x["request"]["path"]) for x in row["actions"]] == [
        ("changePaid", f"/v1/coach/bookings/{a['booking']['id']}/change-paid"),
        ("markNotPaid", f"/v1/coach/bookings/{a['booking']['id']}/mark-not-paid"),
    ]
    assert row["actions"][0]["methods"] == [m for m in fixes[0]["fix"]["methods"] if m != fixes[0]["fix"]["current"]]
    assert row["actions"][1]["confirm"] == fixes[0]["fix"]["notPaidConfirm"]
    changed = await api.post(f"/v1/coach/bookings/{a['booking']['id']}/change-paid", headers=coach, json={"method": "zelle"})
    assert changed.status_code == 200, changed.text[:200]
    states = await _db.db.query("SELECT id, payment_status, pay_method FROM bookings ORDER BY id")
    assert {s["id"]: f"{s['pay_method']}:{s['payment_status']}" for s in states} == {
        a["booking"]["id"]: "zelle:paid_external",
        b["booking"]["id"]: "cash:paid_external",
    }
    undone = await api.post(f"/v1/coach/bookings/{a['booking']['id']}/mark-not-paid", headers=coach, json={})
    assert undone.status_code == 200, undone.text[:200]
    after = await _db.db.query("SELECT id, payment_status FROM bookings ORDER BY id")
    assert {s["id"]: s["payment_status"] for s in after} == {a["booking"]["id"]: "due", b["booking"]["id"]: "paid_external"}
    assert not any(row["id"].startswith("outside:booking") and row["ref"] == a["booking"]["id"] for row in await money.completed(api, teacher))


async def test_registration_fix_changes_only_that_registration(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    event = await world.camp(
        teacher,
        title="Winter Camp",
        audience="juniors",
        ageMin=8,
        ageMax=14,
        capacity=10,
        methods=["venmo", "cash"],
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
            "method": "venmo",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    rid = signed.json()["registration"]["id"]
    coach = await on_the_phone(teacher)
    paid = await api.post(f"/v1/host/registrations/{rid}/mark-paid", headers=coach, json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    row = next(row for row in await money.completed(api, teacher) if row["id"].startswith("outside:registration"))
    assert [(x["key"], x["request"]["path"]) for x in row["actions"]] == [
        ("changePaid", f"/v1/host/registrations/{rid}/change-paid"),
        ("markNotPaid", f"/v1/host/registrations/{rid}/mark-not-paid"),
    ]
    changed = await api.post(f"/v1/host/registrations/{rid}/change-paid", headers=coach, json={"method": "venmo"})
    assert changed.status_code == 200, changed.text[:200]
    [method] = await _db.db.query("SELECT pay_method FROM event_registrations WHERE id = $1", [rid])
    assert method["pay_method"] == "venmo"
    undone = await api.post(f"/v1/host/registrations/{rid}/mark-not-paid", headers=coach, json={})
    assert undone.status_code == 200, undone.text[:200]
    [state] = await _db.db.query("SELECT payment_status FROM event_registrations WHERE id = $1", [rid])
    assert state["payment_status"] == "due"


async def test_order_row_has_no_fix_and_refund_due_clears_it(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo, ava] = await people.kids(parent, ("Noah Kim", "Leo Kim", "Ava Kim"))
    group = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo", "zelle", "cash"], audience="all")
    order = await people.book(api, parent, group["session"]["id"], playerIds=[noah["id"], leo["id"]], method="venmo")
    solo = await _methods_lesson(teacher, startTime="12:00")
    single = await people.book(api, parent, solo["session"]["id"], playerIds=[ava["id"]], method="venmo")
    await people.started(group["session"]["id"])
    await people.started(solo["session"]["id"])
    coach = await on_the_phone(teacher)
    sent = await api.post(f"/v1/orders/{order['order']['id']}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    snap = next(row for row in (await money.read(api, teacher))["pending"] if row["kind"] == "order")["actions"][0]["request"]["body"]["ledgerSnapshot"]
    settled = await api.post(f"/v1/orders/{order['order']['id']}/mark-paid", headers=coach, json={"method": "venmo", "ledgerSnapshot": snap})
    assert settled.status_code == 200, settled.text[:200]
    solo_paid = await api.post(f"/v1/coach/bookings/{single['booking']['id']}/mark-paid", headers=coach, json={"method": "cash"})
    assert solo_paid.status_code == 200, solo_paid.text[:200]
    rows = await money.completed(api, teacher)
    got = next(row for row in rows if row["id"].startswith("outside:order"))
    assert got["actions"] == []
    fixes = [fix for fix in await _summary_rows(api, teacher) if fix.get("fix")]
    assert len(fixes) == 3
    single_row = next(row for row in rows if row["ref"] == single["booking"]["id"] and row["side"] == "receive")
    assert [a["key"] for a in single_row["actions"]] == ["changePaid", "markNotPaid"]
    await _db.db.query(
        "INSERT INTO refunds_due (id, provider_id, booking_id, amount_cents, method, reason) VALUES ('rfd_fix_1', $1, $2, 4500, 'venmo', 'Lesson cancelled')",
        [teacher["providerId"], single["booking"]["id"]],
    )
    cleared = next(
        row
        for row in await money.completed(api, teacher)
        if row["id"].startswith("outside:booking") and row["ref"] == single["booking"]["id"] and row["side"] == "receive"
    )
    assert cleared["actions"] == []
    assert [fix for fix in await _summary_rows(api, teacher) if (fix.get("fix") or {}).get("target", {}).get("bookingId") == single["booking"]["id"]] == []
    for row in await money.completed(api, parent):
        assert row["actions"] == [], row["id"]


async def test_receipt_isolation_across_coaches_and_cohost(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    batch = await _methods_lesson(teacher)
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"]], method="venmo")
    await people.started(batch["session"]["id"])
    coach = await on_the_phone(teacher)
    paid = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=coach, json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    event = await world.camp(
        teacher,
        title="Winter Camp",
        audience="juniors",
        ageMin=8,
        ageMax=14,
        capacity=10,
        methods=["venmo", "cash"],
        options=[{"label": "All three days", "priceCents": 24000}],
    )
    signed = await api.post(
        f"/v1/events/{event['event']['id']}/registrations",
        headers=await on_the_phone(parent),
        json={
            "optionId": event["options"][0]["id"],
            "playerId": leo["id"],
            "entries": [{"playerId": leo["id"], "optionId": event["options"][0]["id"]}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    rid = signed.json()["registration"]["id"]
    reg_paid = await api.post(f"/v1/host/registrations/{rid}/mark-paid", headers=coach, json={"method": "cash"})
    assert reg_paid.status_code == 200, reg_paid.text[:200]
    other = await world.coach("Beth Coach")
    stranger = await on_the_phone(other)
    assert await money.completed(api, other) == []
    before = await _snapshot()
    assert (await api.post(f"/v1/coach/bookings/{made['booking']['id']}/change-paid", headers=stranger, json={"method": "zelle"})).status_code == 404
    assert (await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-not-paid", headers=stranger, json={})).status_code == 404
    assert (await api.post(f"/v1/host/registrations/{rid}/change-paid", headers=stranger, json={"method": "venmo"})).status_code == 404
    assert (await api.post(f"/v1/host/registrations/{rid}/mark-not-paid", headers=stranger, json={})).status_code == 404
    assert (await _snapshot()) == before
    cohost = await world.coach("Cam Cohost")
    await _db.db.query(
        "INSERT INTO event_hosts (id, event_id, user_id, role, status) VALUES ('eho_fix_cohost', $1, $2, 'cohost', 'accepted')",
        [event["event"]["id"], cohost["userId"]],
    )
    assert await money.completed(api, cohost) == []
    cohost_headers = await on_the_phone(cohost)
    before_cohost = await _snapshot()
    assert (await api.post(f"/v1/host/registrations/{rid}/mark-not-paid", headers=cohost_headers, json={})).status_code in (403, 404)
    assert (await api.post(f"/v1/host/registrations/{rid}/change-paid", headers=cohost_headers, json={"method": "venmo"})).status_code in (403, 404)
    assert (await _snapshot()) == before_cohost
    for row in await money.completed(api, parent):
        assert row["actions"] == [], row["id"]
