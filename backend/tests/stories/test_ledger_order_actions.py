import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money, people


async def _order(api: httpx.AsyncClient, started: bool = True, method: str = "venmo", price: int = 4000) -> tuple[dict, dict, dict, str, str]:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=price, methods=[method], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"] for kid in (noah, leo)], method=method)
    if started:
        await people.started(batch["session"]["id"])
    return teacher, parent, batch, made, made["order"]["id"]


async def test_shared_order_coach_actions_and_authority(api: httpx.AsyncClient) -> None:
    teacher, parent, batch, made, order_id = await _order(api)
    mine = (await money.read(api, parent))["pending"]
    assert len(mine) == 1
    assert mine[0]["kind"] == "order" and mine[0]["ref"] == order_id
    assert mine[0]["destination"] == {"kind": "lesson", "path": f"/b/{made['bookings'][0]['id']}"}
    assert [(a["key"], a["request"]["path"]) for a in mine[0]["actions"]] == [
        ("pay", f"/v1/orders/{order_id}/pay-by-card"),
        ("iPaid", f"/v1/orders/{order_id}/mark-sent"),
    ]
    assert mine[0]["actions"][1]["methods"] == ["venmo"]
    theirs = (await money.read(api, teacher))["pending"]
    assert len(theirs) == 1
    assert theirs[0]["destination"] == {"kind": "lesson", "path": f"/sessions/{batch['session']['id']}"}
    assert [a["key"] for a in theirs[0]["actions"]] == ["gotIt", "remind"]
    assert theirs[0]["actions"][0]["request"]["path"] == f"/v1/orders/{order_id}/mark-paid"
    assert theirs[0]["actions"][1]["request"]["path"] == "/v1/coach/money/reminders"
    assert len(theirs[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]) == 64
    stranger = await on_the_phone(await world.coach("Beth Coach"))
    assert (await api.post("/v1/coach/money/reminders", headers=stranger, json={"orderId": order_id})).status_code == 404
    assert (await api.post(f"/v1/orders/{order_id}/mark-paid", headers=stranger, json={"method": "venmo"})).status_code == 404
    before_mixed = await _db.db.query("SELECT count(*)::int AS n FROM notifications")
    mixed = await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"orderId": order_id, "bookingId": "other"})
    assert mixed.status_code == 422, mixed.text[:200]
    assert (await _db.db.query("SELECT count(*)::int AS n FROM notifications")) == before_mixed
    before = await _db.db.query("SELECT count(*)::int AS n FROM notifications")
    reminded = await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"orderId": order_id})
    assert reminded.status_code == 200, reminded.text[:200]
    after = await _db.db.query("SELECT count(*)::int AS n FROM notifications")
    assert after[0]["n"] == before[0]["n"] + 1
    [notice] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'", [parent["userId"]])
    assert notice["body"] == "Noah and Leo · $80."
    assert money.action_keys((await money.read(api, teacher))["pending"][0]) == ["gotIt"]
    assert refusal(await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"orderId": order_id}))[0:3] == (
        409,
        "conflict",
        "already_reminded",
    )


async def test_member_order_reminder_follows_booking_arrangement(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [leo, noah] = await people.kids(parent, ("Leo Kim", "Noah Kim"))
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[leo["id"], noah["id"]], method="venmo")
    await people.started(batch["session"]["id"])
    reminded = await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"orderId": made["order"]["id"]})
    assert reminded.status_code == 200, reminded.text[:200]
    [notice] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'", [parent["userId"]])
    assert notice["body"] == "Leo and Noah · $80."


async def test_stale_order_total_is_rejected_then_fresh_accepted(api: httpx.AsyncClient) -> None:
    teacher, _parent, _batch, made, order_id = await _order(api, method="venmo", price=4000)
    [_first, second] = made["bookings"]
    shown = (await money.read(api, teacher))["pending"]
    assert shown[0]["amountCents"] == 8000
    old = {"method": "venmo", "ledgerSnapshot": shown[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]}
    await _db.db.query("UPDATE bookings SET balance_due_cents = 3300 WHERE id = $1", [second["id"]])
    assert refusal(await api.post(f"/v1/orders/{order_id}/mark-paid", headers=await on_the_phone(teacher), json=old))[0:3] == (
        409,
        "conflict",
        "order_payment_changed",
    )
    fresh = (await money.read(api, teacher))["pending"]
    assert fresh[0]["amountCents"] == 7300
    assert fresh[0]["actions"][0]["request"]["body"]["ledgerSnapshot"] != old["ledgerSnapshot"]
    done = await api.post(
        f"/v1/orders/{order_id}/mark-paid",
        headers=await on_the_phone(teacher),
        json={**old, "ledgerSnapshot": fresh[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]},
    )
    assert done.status_code == 200, done.text[:200]
    assert (await money.read(api, teacher))["pending"] == []
    rows = await money.completed(api, teacher)
    assert [(row["ref"], row["amountCents"]) for row in rows if row["ref"] == order_id] == [(order_id, 7300)]


async def test_stale_order_members_are_rejected(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    third = await world.junior(parent, "Third Junior", 2014)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [third["id"]])
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"], leo["id"], third["id"]], method="venmo")
    order_id = made["order"]["id"]
    [_, old_member, new_member] = made["bookings"]
    cancelled = await api.post(f"/v1/bookings/{new_member['id']}/cancel", headers=await on_the_phone(teacher), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    shown = (await money.read(api, teacher))["pending"]
    assert shown[0]["amountCents"] == 8000
    old = {"method": "venmo", "ledgerSnapshot": shown[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]}
    await api.post(f"/v1/bookings/{old_member['id']}/cancel", headers=await on_the_phone(teacher), json={})
    await _db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [new_member["id"]])
    fresh = (await money.read(api, teacher))["pending"]
    assert fresh[0]["amountCents"] == 8000
    assert fresh[0]["actions"][0]["request"]["body"]["ledgerSnapshot"] != old["ledgerSnapshot"]
    assert refusal(await api.post(f"/v1/orders/{order_id}/mark-paid", headers=await on_the_phone(teacher), json=old))[0:3] == (
        409,
        "conflict",
        "order_payment_changed",
    )
    done = await api.post(
        f"/v1/orders/{order_id}/mark-paid",
        headers=await on_the_phone(teacher),
        json={**old, "ledgerSnapshot": fresh[0]["actions"][0]["request"]["body"]["ledgerSnapshot"]},
    )
    assert done.status_code == 200, done.text[:200]
    receipts = await _db.db.query("SELECT booking_id FROM outside_receipts WHERE booking_id = ANY($1)", [[old_member["id"], new_member["id"]]])
    assert [row["booking_id"] for row in receipts] == [new_member["id"]]


async def test_cancelled_member_keeps_the_order_row(api: httpx.AsyncClient) -> None:
    teacher, parent, batch, made, order_id = await _order(api, started=False)
    cancelled = await api.post(f"/v1/bookings/{made['bookings'][0]['id']}/cancel", headers=await on_the_phone(teacher), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    await people.started(batch["session"]["id"])
    rows = (await money.read(api, teacher))["pending"]
    assert len(rows) == 1
    assert rows[0]["kind"] == "order" and rows[0]["ref"] == order_id and rows[0]["amountCents"] == 4000
    assert [a["key"] for a in rows[0]["actions"]] == ["gotIt", "remind"]
    mine = (await money.read(api, parent))["pending"]
    assert mine[0]["kind"] == "order" and mine[0]["amountCents"] == -4000


async def test_guardian_without_the_order_gets_no_action(api: httpx.AsyncClient) -> None:
    _teacher, parent, _batch, made, order_id = await _order(api)
    eve = await world.player("Eve Kim")
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE order_id = $1", [order_id, eve["userId"]])
    await _db.db.query("UPDATE orders SET payer_user_id = $2 WHERE id = $1", [order_id, eve["userId"]])
    guardian = (await money.read(api, parent))["pending"]
    assert len(guardian) == 1
    assert guardian[0]["ref"] == order_id and guardian[0]["actions"] == []
    assert guardian[0]["destination"] == {"kind": "lesson", "path": f"/b/{made['bookings'][0]['id']}"}
    assert money.action_keys((await money.read(api, eve))["pending"][0]) == ["pay", "iPaid"]


async def test_order_claim_leaves_payer_with_nothing(api: httpx.AsyncClient) -> None:
    teacher, parent, _batch, _made, order_id = await _order(api)
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    mine = (await money.read(api, parent))["pending"]
    assert mine[0]["state"] == "sent" and mine[0]["actions"] == []
    theirs = (await money.read(api, teacher))["pending"]
    assert [a["key"] for a in theirs[0]["actions"]] == ["gotIt", "remind"]
    reminded = await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"orderId": order_id})
    assert reminded.status_code == 200, reminded.text[:200]
    left = await _db.db.query("SELECT sent_at FROM bookings WHERE order_id = $1", [order_id])
    assert all(row["sent_at"] is not None for row in left)
    [notice] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'", [parent["userId"]])
    assert "Please check your payment to" in notice["body"]
    assert money.action_keys((await money.read(api, teacher))["pending"][0]) == ["gotIt"]


async def test_partly_claimed_order_splits_into_member_rows(api: httpx.AsyncClient) -> None:
    teacher, parent, _batch, made, _order_id = await _order(api)
    [first, second] = [b["id"] for b in made["bookings"]]
    sent = await api.post(f"/v1/bookings/{first}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    seen_parent = await money.read(api, parent)
    assert seen_parent["pendingCount"] == 2
    assert seen_parent["pendingIncomplete"] is False
    parent_rows = {r["ref"]: r for r in seen_parent["pending"]}
    assert [(parent_rows[first]["side"], parent_rows[first]["state"], parent_rows[first]["amountCents"], money.action_keys(parent_rows[first]))] == [
        ("pay", "sent", -4000, [])
    ]
    assert [(parent_rows[second]["side"], parent_rows[second]["state"], parent_rows[second]["amountCents"], money.action_keys(parent_rows[second]))] == [
        ("pay", "due", -4000, ["pay", "iPaid"])
    ]
    seen_teacher = await money.read(api, teacher)
    assert seen_teacher["pendingCount"] == 2
    assert seen_teacher["pendingIncomplete"] is False
    teacher_rows = {r["ref"]: r for r in seen_teacher["pending"]}
    assert [(teacher_rows[first]["side"], teacher_rows[first]["state"], teacher_rows[first]["amountCents"], money.action_keys(teacher_rows[first]))] == [
        ("receive", "sent", 4000, ["gotIt", "remind"])
    ]
    assert [(teacher_rows[second]["side"], teacher_rows[second]["state"], teacher_rows[second]["amountCents"], money.action_keys(teacher_rows[second]))] == [
        ("receive", "due", 4000, ["gotIt", "remind"])
    ]
