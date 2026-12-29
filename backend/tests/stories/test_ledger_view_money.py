import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people


async def _family() -> tuple[dict, dict, dict, dict]:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [mia, leo] = await people.kids(parent, ("Mia Kim", "Leo Kim"))
    return teacher, parent, mia, leo


async def _private(teacher: dict, methods: list[str]) -> dict:
    return await money.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=methods, audience="all")


async def _pay_card_checkout(api: httpx.AsyncClient, person: dict, checkout_url: str) -> str:
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout_url).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:200]
    return payment


async def test_venmo_lesson_stays_pending_until_confirmed(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, _ = await _family()
    batch = await _private(teacher, ["venmo", "cash"])
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"]], method="venmo")
    bid = made["booking"]["id"]
    await people.started(batch["session"]["id"])
    assert (await money.read(api, parent))["pending"][0]["state"] == "due"
    assert ((await money.read(api, parent))["pending"][0]["label"], (await money.read(api, parent))["pending"][0]["amountCents"]) == ("To pay", -9000)
    theirs = (await money.read(api, teacher))["pending"][0]
    assert (theirs["state"], theirs["label"], theirs["amountCents"], theirs["person"]) == ("due", "Waiting for payment", 9000, "Pat")
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    mine = (await money.read(api, parent))["pending"][0]
    assert (mine["state"], mine["amountCents"], mine["method"], mine["actions"]) == ("sent", -9000, "venmo", [])
    assert mine["label"].startswith("You paid $90")
    got = (await money.read(api, teacher))["pending"][0]
    assert (got["state"], got["amountCents"], got["method"]) == ("sent", 9000, "venmo")
    assert got["label"].startswith("Pat says they paid $90")
    assert [a["key"] for a in got["actions"]] == ["gotIt", "remind"]
    await _db.db.query("UPDATE bookings SET sent_at = now() - interval '1 year' WHERE id = $1", [bid])
    assert (await money.read(api, parent))["pending"][0]["state"] == "sent"
    assert await money.completed(api, parent) == []
    paid = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=await on_the_phone(teacher), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:200]
    assert ((await money.read(api, parent))["pendingCount"], (await money.read(api, teacher))["pendingCount"]) == (0, 0)
    assert [(r["state"], r["amountCents"]) for r in await money.completed(api, parent)] == [("paid", -9000)]
    assert [(r["state"], r["amountCents"]) for r in await money.completed(api, teacher)] == [("paid", 9000)]


async def test_failed_card_reads_to_pay_with_fee(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, _ = await _family()
    await people.connect_card(api, teacher)
    batch = await _private(teacher, ["card", "venmo"])
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"]], method="card")
    bid = made["booking"]["id"]
    await _db.db.query("UPDATE payments SET status = 'canceled' WHERE booking_id = $1", [bid])
    await _db.db.query("UPDATE bookings SET payment_status = 'failed', status = 'attended', charge_failed_at = now() WHERE id = $1", [bid])
    await people.started(batch["session"]["id"])
    [fee] = await _db.db.query("SELECT processing_fee_cents AS fee FROM payments WHERE booking_id = $1 ORDER BY created_at LIMIT 1", [bid])
    mine = (await money.read(api, parent))["pending"][0]
    assert mine["state"] == "failed" and mine["amountCents"] == -(9000 + fee["fee"])
    assert mine["label"].startswith("Card didn’t go through (includes ") and mine["label"].endswith(" card fee)")
    theirs = (await money.read(api, teacher))["pending"][0]
    assert (theirs["state"], theirs["label"], theirs["amountCents"]) == ("failed", "Waiting for payment", 9000)


async def test_order_is_one_row_with_the_sum(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo", "cash"], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"], leo["id"]], method="venmo")
    await people.started(batch["session"]["id"])
    whole = await money.read(api, parent)
    assert len(whole["pending"]) == 1
    assert whole["pending"][0]["kind"] == "order" and whole["pending"][0]["ref"] == made["order"]["id"] and whole["pending"][0]["amountCents"] == -8000
    assert "Mia and Leo" in whole["pending"][0]["title"]
    assert (await money.read(api, teacher))["pending"][0]["amountCents"] == 8000
    sent = await api.post(f"/v1/orders/{made['order']['id']}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    again = (await money.read(api, parent))["pending"][0]
    assert (again["kind"], again["state"], again["amountCents"]) == ("order", "sent", -8000)


async def test_pay_later_order_keeps_one_row_per_kid(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    await people.connect_card(api, teacher)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], cardTiming="after_session", audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"], leo["id"]], method="card")
    await _db.db.query(
        "UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE order_id = $1", [made["order"]["id"]]
    )
    rows = (await money.read(api, parent))["pending"]
    assert len(rows) == 2
    assert all(row["kind"] == "booking" and row["state"] == "failed" for row in rows)


async def test_camp_order_is_one_row_then_one_completed_row(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    await people.connect_card(api, teacher)
    event = await world.camp(
        teacher,
        title="Winter Junior Camp",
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
            "playerId": mia["id"],
            "entries": [{"playerId": mia["id"], "optionId": event["options"][0]["id"]}, {"playerId": leo["id"], "optionId": event["options"][0]["id"]}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    order_id = signed.json()["order"]["id"]
    pending = (await money.read(api, parent))["pending"]
    assert [(row["kind"], row["ref"], row["amountCents"], row["state"]) for row in pending] == [("order", order_id, -48000, "due")]
    assert pending[0]["whenText"] != ""
    assert [(row["kind"], row["amountCents"]) for row in (await money.read(api, teacher))["pending"]] == [("order", 48000)]
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    snap = next(row for row in (await money.read(api, teacher))["pending"] if row["kind"] == "order")["actions"][0]["request"]["body"]["ledgerSnapshot"]
    settled = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=await on_the_phone(teacher), json={"method": "venmo", "ledgerSnapshot": snap})
    assert settled.status_code == 200, settled.text[:200]
    assert ((await money.read(api, parent))["pending"], (await money.read(api, teacher))["pending"]) == ([], [])
    mine = [row for row in await money.completed(api, parent) if row["ref"] == order_id]
    theirs = [row for row in await money.completed(api, teacher) if row["ref"] == order_id]
    assert [(row["kind"], row["amountCents"]) for row in mine] == [("order", -48000)]
    assert [(row["kind"], row["amountCents"]) for row in theirs] == [("order", 48000)]
    assert [row["label"] for row in mine] == ["Paid by Venmo"]
    assert [row["label"] for row in theirs] == ["Received"]


async def test_partial_claim_splits_into_member_rows(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"], leo["id"]], method="venmo")
    await people.started(batch["session"]["id"])
    [first, second] = [b["id"] for b in made["bookings"]]
    sent = await api.post(f"/v1/bookings/{first}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    seen_parent = await money.read(api, parent)
    assert seen_parent["pendingCount"] == 2
    assert seen_parent["pendingIncomplete"] is False
    parent_rows = {r["ref"]: r for r in seen_parent["pending"]}
    assert (parent_rows[first]["state"], parent_rows[first]["amountCents"], money.action_keys(parent_rows[first])) == ("sent", -4000, [])
    assert (parent_rows[second]["state"], parent_rows[second]["amountCents"], money.action_keys(parent_rows[second])) == (
        "due",
        -4000,
        ["pay", "iPaid"],
    )
    seen_teacher = await money.read(api, teacher)
    assert seen_teacher["pendingCount"] == 2
    assert seen_teacher["pendingIncomplete"] is False
    teacher_rows = {r["ref"]: r for r in seen_teacher["pending"]}
    assert (teacher_rows[first]["state"], teacher_rows[first]["amountCents"], money.action_keys(teacher_rows[first])) == (
        "sent",
        4000,
        ["gotIt", "remind"],
    )
    assert (teacher_rows[second]["state"], teacher_rows[second]["amountCents"], money.action_keys(teacher_rows[second])) == (
        "due",
        4000,
        ["gotIt", "remind"],
    )


async def test_settled_and_owing_kids_split_completed_and_pending(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"], leo["id"]], method="venmo")
    await people.started(batch["session"]["id"])
    [first, second] = [b["id"] for b in made["bookings"]]
    paid = await api.post(f"/v1/coach/bookings/{first}/mark-paid", headers=await on_the_phone(teacher), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:200]
    seen = await money.read(api, parent)
    assert seen["pendingIncomplete"] is False
    assert [(row["ref"], row["state"], row["amountCents"], money.action_keys(row)) for row in seen["pending"]] == [(second, "due", -4000, ["pay", "iPaid"])]
    assert [(row["state"], row["amountCents"]) for row in await money.completed(api, parent)] == [("paid", -4000)]


async def test_mixed_timing_order_maps_each_failed_row(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    await people.connect_card(api, teacher)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], cardTiming="after_session", audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"], leo["id"]], method="card")
    await _db.db.query(
        "UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE order_id = $1", [made["order"]["id"]]
    )
    assert len((await money.read(api, parent))["pending"]) == 2
    await _db.db.query("UPDATE bookings SET card_timing = 'at_booking' WHERE id = $1", [made["bookings"][0]["id"]])
    seen = await money.read(api, parent)
    assert seen["pendingIncomplete"] is False
    assert len(seen["pending"]) == 2
    assert all(row["kind"] == "booking" and row["state"] == "failed" for row in seen["pending"])
    assert all(money.action_keys(row) == ["tryAgain"] for row in seen["pending"])


async def test_pending_count_counts_each_mapped_row(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    assert (await money.read(api, parent))["pending"] == []
    assert (await money.read(api, parent))["pendingCount"] == 0
    assert (await money.read(api, parent))["pendingIncomplete"] is False
    solo = await money.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], audience="all")
    solo_made = await people.book(api, parent, solo["session"]["id"], playerIds=[mia["id"]], method="venmo")
    assert (await money.read(api, parent))["pendingCount"] == 1
    assert (await money.read(api, parent))["pendingIncomplete"] is False
    clinic = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all", startTime="07:00")
    order = await people.book(api, parent, clinic["session"]["id"], playerIds=[mia["id"], leo["id"]], method="venmo")
    sent = await api.post(f"/v1/bookings/{order['bookings'][0]['id']}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    mixed = await money.read(api, parent)
    assert mixed["pendingIncomplete"] is False
    assert mixed["pendingCount"] == 3
    rows = {row["ref"]: row for row in mixed["pending"]}
    assert (rows[solo_made["booking"]["id"]]["state"], rows[solo_made["booking"]["id"]]["amountCents"]) == ("due", -9000)
    assert money.action_keys(rows[solo_made["booking"]["id"]]) == ["pay", "iPaid"]
    assert (rows[order["bookings"][0]["id"]]["state"], rows[order["bookings"][0]["id"]]["amountCents"]) == ("sent", -4000)
    assert money.action_keys(rows[order["bookings"][0]["id"]]) == []
    assert (rows[order["bookings"][1]["id"]]["state"], rows[order["bookings"][1]["id"]]["amountCents"]) == ("due", -4000)
    assert money.action_keys(rows[order["bookings"][1]["id"]]) == ["pay", "iPaid"]


async def test_pay_later_failures_stay_pending_without_flag(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    await people.connect_card(api, teacher)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], cardTiming="after_session", audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"], leo["id"]], method="card")
    await _db.db.query(
        "UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE order_id = $1", [made["order"]["id"]]
    )
    assert (await money.read(api, parent))["pendingCount"] == 2
    assert (await money.read(api, parent))["pendingIncomplete"] is False
    await _db.db.query("UPDATE bookings SET card_timing = 'at_booking' WHERE id = $1", [made["bookings"][0]["id"]])
    seen = await money.read(api, parent)
    assert seen["pendingIncomplete"] is False
    assert len(seen["pending"]) == 2
    assert all(money.action_keys(row) == ["tryAgain"] for row in seen["pending"])
    old = await money.read(api, parent, before="2026-01")
    assert old["pending"] == [] and old["pendingCount"] == 0 and old["pendingIncomplete"] is False


async def test_provider_before_window_has_early_got_it_and_remind(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, _ = await _family()
    batch = await _private(teacher, ["venmo"])
    await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"]], method="venmo")
    assert len((await money.read(api, parent))["pending"]) == 1
    early = await money.read(api, teacher)
    assert (early["pendingCount"], early["pendingIncomplete"]) == (1, False)
    assert early["pending"][0]["kind"] == "booking" and early["pending"][0]["side"] == "receive" and early["pending"][0]["state"] == "due"
    assert money.action_keys(early["pending"][0]) == ["gotIt", "remind"]


async def test_completed_cursor_page_hides_pending_rows(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"], leo["id"]], method="venmo")
    await people.started(batch["session"]["id"])
    sent = await api.post(f"/v1/bookings/{made['bookings'][0]['id']}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    seen = await money.read(api, parent)
    assert seen["pendingCount"] == 2
    assert seen["pendingIncomplete"] is False
    old = await money.read(api, parent, before="2099-01")
    assert old["pending"] == [] and old["pendingCount"] == 0 and old["pendingIncomplete"] is False


async def test_payer_hold_is_a_shown_row(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, _ = await _family()
    await people.connect_card(api, teacher)
    batch = await _private(teacher, ["card"])
    await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"]], method="card")
    seen = await money.read(api, parent)
    assert (seen["pendingCount"], seen["pendingIncomplete"]) == (1, False)


async def test_scoping_pending_for_guardian_completed_for_payer(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    eve = await world.player("Eve Kim")
    owed = await money.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], audience="all")
    booking = await people.book(api, parent, owed["session"]["id"], playerIds=[mia["id"]], method="venmo")
    await people.started(owed["session"]["id"])
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [booking["booking"]["id"], eve["userId"]])
    mine = (await money.read(api, parent))["pending"]
    assert [(row["ref"], row["side"], row["amountCents"]) for row in mine] == [(booking["booking"]["id"], "pay", -9000)]
    theirs = (await money.read(api, eve))["pending"]
    assert [(row["ref"], row["side"]) for row in theirs] == [(booking["booking"]["id"], "pay")]
    await people.connect_card(api, teacher)
    paid_lesson = await money.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"], audience="all", startTime="07:00")
    card = await people.book(api, parent, paid_lesson["session"]["id"], playerIds=[leo["id"]], method="card")
    await _pay_card_checkout(api, parent, card["checkoutUrl"])
    await _db.db.query("UPDATE payments SET payer_user_id = $2 WHERE booking_id = $1", [card["booking"]["id"], eve["userId"]])
    assert await money.completed(api, parent) == []
    assert [(row["side"], row["state"]) for row in await money.completed(api, eve)] == [("pay", "paid")]
    assert [(row["side"], row["person"]) for row in await money.completed(api, teacher)] == [("receive", "Eve")]


async def test_held_checkout_is_payer_only_with_fee(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    await people.connect_card(api, teacher)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], cardTiming="at_booking", audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"], leo["id"]], method="card")
    assert [b["status"] for b in made["bookings"]] == ["held", "held"]
    mine = (await money.read(api, parent))["pending"]
    assert len(mine) == 1
    assert (mine[0]["kind"], mine[0]["side"], mine[0]["state"]) == ("order", "pay", "due")
    assert mine[0]["label"].startswith("To pay (includes ") and mine[0]["label"].endswith(" card fee)")
    [fee] = await _db.db.query("SELECT sum(processing_fee_cents)::int AS fee FROM payments WHERE order_id = $1", [made["order"]["id"]])
    assert mine[0]["amountCents"] == -(8000 + fee["fee"])
    assert (await money.read(api, teacher))["pending"] == []
    await _db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE order_id = $1", [made["order"]["id"]])
    assert (await money.read(api, parent))["pending"] == []


async def test_cash_counts_as_pending_and_todo(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, _ = await _family()
    batch = await _private(teacher, ["cash"])
    await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"]], method="cash")
    assert (await money.read(api, parent))["pendingCount"] == 1
    todo = await api.get("/v1/todo", headers=await on_the_phone(parent))
    assert todo.status_code == 200, todo.text[:200]
    assert todo.json()["badge"] == 1
    [card] = todo.json()["cards"]
    assert card["kind"] == "pay"
    assert card["text"] == f"You need to pay Alex $90 for Mia’s Clinic on {world.day_text(4)}."
    assert [action["key"] for action in card["actions"]] == ["pay"]


async def test_foreign_eyes_see_nothing(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, _ = await _family()
    await people.connect_card(api, teacher)
    batch = await _private(teacher, ["card"])
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"]], method="card")
    await _pay_card_checkout(api, parent, made["checkoutUrl"])
    for person in (await world.player("Sam Stranger"), await world.coach("Beth Coach")):
        seen = await money.read(api, person)
        assert seen["pendingCount"] == 0
        assert seen["completed"] == []
    assert all(row["side"] == "pay" for row in await money.completed(api, parent))
    assert all(row["side"] == "receive" for row in await money.completed(api, teacher))
    assert "Mia Kim" not in str(await money.read(api, teacher))


async def test_unmappable_states_make_no_rows(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    sessions = []
    for n, _title in enumerate(["Waived", "Refund open", "Partial"]):
        batch = await money.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"], audience="all", startTime=f"{7 + n:02d}:00")
        sessions.append(batch)
    waived = await people.book(api, parent, sessions[0]["session"]["id"], playerIds=[mia["id"]], method="cash")
    refund_open = await people.book(api, parent, sessions[1]["session"]["id"], playerIds=[mia["id"]], method="cash")
    partial = await people.book(api, parent, sessions[2]["session"]["id"], playerIds=[mia["id"]], method="cash")
    await _db.db.query("UPDATE bookings SET payment_status = 'waived' WHERE id = $1", [waived["booking"]["id"]])
    await people.connect_card(api, teacher)
    card_batch = await money.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"], audience="all", startTime="12:00")
    card = await people.book(api, parent, card_batch["session"]["id"], playerIds=[leo["id"]], method="card")
    await _pay_card_checkout(api, parent, card["checkoutUrl"])
    await _db.db.query("UPDATE payments SET disputed_at = now(), status = 'disputed' WHERE booking_id = $1", [card["booking"]["id"]])
    await _db.db.query("UPDATE bookings SET payment_status = 'disputed' WHERE id = $1", [card["booking"]["id"]])
    coach = await on_the_phone(teacher)
    paid = await api.post(f"/v1/coach/bookings/{refund_open['booking']['id']}/mark-paid", headers=coach, json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    cancelled = await api.post(f"/v1/bookings/{refund_open['booking']['id']}/cancel", headers=coach, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    await _db.db.query("UPDATE bookings SET sent_method = 'venmo', sent_at = now(), sent_cents = 4000 WHERE id = $1", [partial["booking"]["id"]])
    await people.started(sessions[2]["session"]["id"])
    mine = await money.read(api, parent)
    theirs = await money.read(api, teacher)
    everything = str([mine, theirs])
    assert waived["booking"]["id"] not in everything
    assert card["booking"]["id"] not in everything
    assert [(row["ref"], row["state"], row["amountCents"]) for row in mine["pending"] if row["ref"] == partial["booking"]["id"]] == [
        (partial["booking"]["id"], "sent", -4000)
    ]
    assert [row for row in await money.completed(api, teacher) if row["state"] == "refunded"] == []
    assert all(row["state"] not in ("paid", "refunded") for row in mine["pending"])
