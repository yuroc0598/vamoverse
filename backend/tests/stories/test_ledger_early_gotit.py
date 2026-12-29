import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money, people


async def _summary(api: httpx.AsyncClient, teacher: dict) -> dict:
    seen = await api.get("/v1/coach/money/summary", headers=await on_the_phone(teacher), params={"days": 30})
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_future_cash_booking_has_one_early_got_it(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    first = await money.lesson(teacher, methods=["venmo", "zelle", "cash"], startTime="08:00")
    second = await money.lesson(teacher, methods=["venmo", "zelle", "cash"], startTime="11:00")
    a = await people.book(api, parent, first["session"]["id"], playerIds=[noah["id"]], method="cash")
    b = await people.book(api, parent, second["session"]["id"], playerIds=[leo["id"]], method="cash")
    rows = (await money.read(api, teacher))["pending"]
    assert sorted(row["ref"] for row in rows) == sorted([a["booking"]["id"], b["booking"]["id"]])
    row = money.by_ref(rows, a["booking"]["id"])
    assert row["kind"] == "booking" and row["side"] == "receive" and row["state"] == "due" and row["amountCents"] == 9000
    assert row["destination"] == {"kind": "lesson", "path": f"/sessions/{first['session']['id']}"}
    assert [(x["key"], x["request"]["path"]) for x in row["actions"]] == [("gotIt", f"/v1/coach/bookings/{a['booking']['id']}/mark-paid")]
    assert row["actions"][0]["methods"] == ["venmo", "zelle", "cash"]
    assert row["actions"][0]["defaultMethod"] == "cash"
    paid = await api.post(f"/v1/coach/bookings/{a['booking']['id']}/mark-paid", headers=await on_the_phone(teacher), json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    states = await _db.db.query("SELECT id, payment_status, pay_method FROM bookings ORDER BY id")
    assert {s["id"]: f"{s['payment_status']}:{s['pay_method']}" for s in states} == {a["booking"]["id"]: "paid_external:cash", b["booking"]["id"]: "due:cash"}
    assert [row["ref"] for row in (await money.read(api, teacher))["pending"]] == [b["booking"]["id"]]
    done = [row for row in await money.completed(api, teacher) if row["ref"] == a["booking"]["id"] and row["side"] == "receive"]
    assert len(done) == 1


async def test_early_row_offers_remind_before_the_window_opens(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher, methods=["venmo", "zelle", "cash"])
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    bid = made["booking"]["id"]
    [early] = (await money.read(api, teacher))["pending"]
    assert early["actions"][0]["key"] == "gotIt"
    assert early["actions"][0]["defaultMethod"] == "venmo"
    assert money.action_keys(early) == ["gotIt", "remind"]
    await people.started(batch["session"]["id"])
    opened = (await money.read(api, teacher))["pending"]
    assert len(opened) == 1
    assert opened[0]["id"] == early["id"]
    assert money.action_keys(opened[0]) == ["gotIt", "remind"]
    assert ((await _summary(api, teacher))["comingUp"] or {}).get("rows", []) == []
    reminded = await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"bookingId": bid})
    assert reminded.status_code == 200, reminded.text[:200]
    assert money.action_keys((await money.read(api, teacher))["pending"][0]) == ["gotIt"]


async def test_early_row_leaves_other_reads_unchanged(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher, methods=["venmo", "zelle", "cash"])
    await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    before = (await money.read(api, parent))["pending"]
    summary = await _summary(api, teacher)
    assert summary["owed"] == []
    assert [row["bookingId"] for row in summary["comingUp"]["rows"]] != []
    assert (await money.read(api, parent))["pending"] == before
    payer = (await money.read(api, parent))["pending"][0]
    assert money.action_keys(payer) == ["pay", "iPaid"]
    assert (await money.read(api, teacher))["pendingIncomplete"] is False


async def test_shared_future_order_has_got_it_and_remind(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"], leo["id"]], method="venmo")
    order_id = made["order"]["id"]
    rows = (await money.read(api, teacher))["pending"]
    assert len(rows) == 1
    assert rows[0]["kind"] == "order" and rows[0]["ref"] == order_id and rows[0]["amountCents"] == 8000
    assert [a["key"] for a in rows[0]["actions"]] == ["gotIt", "remind"]
    assert (await money.read(api, teacher))["pendingIncomplete"] is False
    assert len(((await _summary(api, teacher))["comingUp"] or {}).get("rows", [])) == 2
    coach = await on_the_phone(teacher)
    reminded = await api.post("/v1/coach/money/reminders", headers=coach, json={"orderId": order_id})
    assert reminded.status_code == 200, reminded.text[:200]
    assert (await api.post(f"/v1/orders/{order_id}/mark-paid", headers=await on_the_phone(parent), json={"method": "venmo"})).status_code == 404
    assert (
        await api.post(f"/v1/orders/{order_id}/mark-paid", headers=coach, json={"method": "venmo", "bookingId": made["bookings"][0]["id"]})
    ).status_code == 422
    assert (await api.post(f"/v1/orders/{made['bookings'][0]['id']}/mark-paid", headers=coach, json={"method": "venmo"})).status_code == 404
    assert (await api.post("/v1/coach/money/reminders", headers=coach, json={"orderId": made["bookings"][0]["id"]})).status_code == 404
    snap = rows[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]
    done = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=coach, json={"method": "venmo", "ledgerSnapshot": snap})
    assert done.status_code == 200, done.text[:200]
    for person, cents in ((teacher, 8000), (parent, -8000)):
        seen = await money.read(api, person)
        assert seen["pending"] == []
        rows = [row for month in seen["completed"] for row in month["rows"]]
        assert [(row["kind"], row["ref"], row["state"], row["amountCents"], row["actions"]) for row in rows if row["ref"] == order_id] == [
            ("order", order_id, "paid", cents, [])
        ]
    assert refusal(await api.post(f"/v1/orders/{order_id}/mark-paid", headers=coach, json={"method": "venmo"}))[0:3] == (409, "conflict", "nothing_owed")


async def test_card_timing_bookings_have_no_early_row(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    await people.connect_card(api, teacher)
    day_before = await money.lesson(teacher, methods=["card", "venmo"], cardTiming="at_booking", startTime="08:00")
    charging = await money.lesson(teacher, methods=["card", "venmo"], cardTiming="at_booking", startTime="11:00")
    a = await people.book(api, parent, day_before["session"]["id"], playerIds=[noah["id"]], method="venmo")
    b = await people.book(api, parent, charging["session"]["id"], playerIds=[leo["id"]], method="venmo")
    await _db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'day_before', payment_status = 'due' WHERE id = $1", [a["booking"]["id"]])
    await _db.db.query(
        "UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'charging' WHERE id = $1", [b["booking"]["id"]]
    )
    coming = ((await _summary(api, teacher))["comingUp"] or {}).get("rows", [])
    assert len(coming) > 0
    assert (await money.read(api, teacher))["pending"] == []


async def test_claimed_early_row_has_got_it_and_remind(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    claimed = await money.lesson(teacher, methods=["venmo", "zelle", "cash"], startTime="08:00")
    paid = await money.lesson(teacher, methods=["venmo", "zelle", "cash"], startTime="11:00")
    c = await people.book(api, parent, claimed["session"]["id"], playerIds=[noah["id"]], method="venmo")
    p = await people.book(api, parent, paid["session"]["id"], playerIds=[leo["id"]], method="cash")
    sent = await api.post(f"/v1/bookings/{c['booking']['id']}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    settled = await api.post(f"/v1/coach/bookings/{p['booking']['id']}/mark-paid", headers=await on_the_phone(teacher), json={"method": "cash"})
    assert settled.status_code == 200, settled.text[:200]
    rows = (await money.read(api, teacher))["pending"]
    assert [(row["kind"], row["ref"], row["side"], row["state"], row["amountCents"]) for row in rows] == [
        ("booking", c["booking"]["id"], "receive", "sent", 9000)
    ]
    assert money.action_keys(rows[0]) == ["gotIt", "remind"]


async def test_reading_writes_nothing_and_other_coach_sees_nothing(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher, methods=["venmo", "zelle", "cash"])
    await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="cash")
    other = await world.coach("Beth Coach")
    before = await _db.db.query("SELECT count(*)::int AS n FROM bookings")
    await money.read(api, teacher)
    await money.read(api, parent)
    assert (await money.read(api, other))["pending"] == []
    assert (await _db.db.query("SELECT count(*)::int AS n FROM bookings")) == before
