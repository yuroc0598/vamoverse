import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people


async def _claim_cards(api: httpx.AsyncClient, teacher: dict) -> list[dict]:
    seen = await api.get("/v1/todo", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    return [card for card in seen.json().get("cards", []) if card.get("kind") == "claim"]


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


async def test_pre_window_claim_is_one_coach_row_with_got_it_and_remind(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await _methods_lesson(teacher)
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    bid = made["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    before = await _db.db.query("SELECT count(*)::int AS n FROM bookings")
    rows = (await money.read(api, teacher))["pending"]
    mine = [row for row in rows if row["ref"] == bid]
    assert len(mine) == 1
    assert mine[0]["id"] == f"pending:booking:{bid}:receive"
    assert mine[0]["kind"] == "booking" and mine[0]["side"] == "receive" and mine[0]["state"] == "sent"
    assert mine[0]["person"] == "Pat" and mine[0]["amountCents"] == 9000 and mine[0]["method"] == "venmo"
    assert mine[0]["destination"] == {"kind": "lesson", "path": f"/sessions/{batch['session']['id']}"}
    assert [(a["key"], a["request"]["path"]) for a in mine[0]["actions"]] == [
        ("gotIt", f"/v1/coach/bookings/{bid}/mark-paid"),
        ("remind", "/v1/coach/money/reminders"),
    ]
    assert mine[0]["actions"][0]["confirm"] == f"Received $90 from Pat by Venmo for Noah’s Clinic, {world.day_text(4)}?"
    assert "notYet" not in [a["key"] for row in rows for a in row["actions"]]
    assert len({row["id"] for row in rows}) == len(rows)
    seen = await money.read(api, teacher)
    assert seen["pendingCount"] == len(rows) and seen["pendingIncomplete"] is False
    reminded = await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"bookingId": bid})
    assert reminded.status_code == 200, reminded.text[:200]
    payer = [row for row in (await money.read(api, parent))["pending"] if row["ref"] == bid]
    assert len(payer) == 1
    assert payer[0]["side"] == "pay" and payer[0]["state"] == "sent" and payer[0]["actions"] == []
    for name in ("Ken Ito", "Maya Chen"):
        other = await world.player(name)
        assert all(row["ref"] != bid for row in (await money.read(api, other))["pending"])
    assert (await _db.db.query("SELECT count(*)::int AS n FROM bookings")) == before
    paid = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=await on_the_phone(teacher), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:200]
    [state] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    assert state["payment_status"] == "paid_external"
    assert [row for row in (await money.read(api, teacher))["pending"] if row["ref"] == bid] == []
    done = [row for row in await money.completed(api, teacher) if row["ref"] == bid and row["side"] == "receive"]
    assert len(done) == 1
    assert await _claim_cards(api, teacher) == []


async def test_claim_survives_the_window_and_returns_after_not_received(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await _methods_lesson(teacher)
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    bid = made["booking"]["id"]
    assert (await money.read(api, teacher))["pending"][0]["state"] == "due"
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    early = (await money.read(api, teacher))["pending"]
    assert [(row["id"], row["kind"], row["ref"], row["state"], row["amountCents"]) for row in early] == [
        (f"pending:booking:{bid}:receive", "booking", bid, "sent", 9000)
    ]
    assert money.action_keys(early[0]) == ["gotIt", "remind"]
    assert early[0]["actions"][0]["confirm"] == f"Received $90 from Pat by Venmo for Noah’s Clinic, {world.day_text(4)}?"
    reminded = await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"bookingId": bid})
    assert reminded.status_code == 200, reminded.text[:200]
    assert [(row["ref"], row["side"], row["state"], len(row["actions"])) for row in (await money.read(api, parent))["pending"]] == [(bid, "pay", "sent", 0)]
    assert (await money.read(api, await world.player("Ken Ito")))["pending"] == []
    await people.started(batch["session"]["id"])
    opened = (await money.read(api, teacher))["pending"]
    assert len(opened) == 1 and opened[0]["id"] == early[0]["id"]
    assert money.action_keys(opened[0]) == ["gotIt"]
    await _db.db.query(
        "UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now() WHERE id = $1", [bid]
    )
    after = (await money.read(api, teacher))["pending"]
    assert [(row["id"], row["state"]) for row in after] == [(early[0]["id"], "due")]
    assert await _claim_cards(api, teacher) == []


async def test_shared_order_claim_stays_one_whole_row(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo", "zelle", "cash"], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"], leo["id"]], method="venmo")
    order_id = made["order"]["id"]
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    rows = (await money.read(api, teacher))["pending"]
    assert [(row["id"], row["kind"], row["ref"], row["state"], row["amountCents"]) for row in rows] == [
        (f"pending:order:{order_id}:receive", "order", order_id, "sent", 8000)
    ]
    assert [(a["key"], a["request"]["path"]) for a in rows[0]["actions"]] == [
        ("gotIt", f"/v1/orders/{order_id}/mark-paid"),
        ("remind", "/v1/coach/money/reminders"),
    ]
    assert len(await _claim_cards(api, teacher)) == 1
    snap = rows[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]
    done = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=await on_the_phone(teacher), json={"method": "venmo", "ledgerSnapshot": snap})
    assert done.status_code == 200, done.text[:200]
    assert (await money.read(api, teacher))["pending"] == []
