import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money, people
from tests.stories.conftest import keyed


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


async def test_automatic_card_refund_is_completed_both_sides(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, _ = await _family()
    await people.connect_card(api, teacher)
    batch = await _private(teacher, ["card", "venmo"])
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"]], method="card")
    bid = made["booking"]["id"]
    await _pay_card_checkout(api, parent, made["checkoutUrl"])
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=await on_the_phone(teacher), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    [fee] = await _db.db.query("SELECT processing_fee_cents AS fee FROM payments WHERE booking_id = $1 ORDER BY created_at LIMIT 1", [bid])
    assert (await money.read(api, parent))["pending"] == []
    assert (await money.read(api, teacher))["pending"] == []
    mine = [row for row in await money.completed(api, parent) if row["state"] == "refunded"]
    assert len(mine) == 1
    assert mine[0]["method"] == "card" and mine[0]["amountCents"] == 9000 + fee["fee"] and mine[0]["actions"] == []
    theirs = [row for row in await money.completed(api, teacher) if row["state"] == "refunded"]
    assert len(theirs) == 1
    assert theirs[0]["method"] == "card" and theirs[0]["amountCents"] == -9000 and theirs[0]["actions"] == []


async def test_outside_refund_travels_coach_to_payer(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, _ = await _family()
    batch = await _private(teacher, ["cash"])
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"]], method="cash")
    bid = made["booking"]["id"]
    coach = await on_the_phone(teacher)
    paid = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=coach, json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=coach, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    [owed] = (await money.read(api, teacher))["pending"]
    assert (owed["kind"], owed["ref"], owed["state"], owed["amountCents"]) == ("booking", bid, "due", -9000)
    assert owed["label"].startswith("Refund to ")
    refund = owed["actions"][0]
    assert refund["key"] == "iRefunded" and refund["request"]["path"] == f"/v1/coach/bookings/{bid}/refund-sent"
    [coming] = (await money.read(api, parent))["pending"]
    assert (coming["side"], coming["state"], coming["amountCents"]) == ("pay", "due", 9000)
    assert coming["label"] == "Alex still has to send it" and coming["actions"] == []
    assert refusal(await api.post("/v1/money/refunds/unknown/refund-got-it", headers=await on_the_phone(parent), json={}))[0] == 404
    first = await api.post(f"/v1/coach/bookings/{bid}/refund-sent", headers=coach, json={"refundId": refund["request"]["body"]["refundId"]})
    assert first.status_code == 200, first.text[:200]
    assert (await money.read(api, teacher))["pending"] == []
    [row] = [r for r in await money.completed(api, teacher) if r["id"] == owed["id"]]
    assert (row["state"], row["amountCents"], row["actions"]) == ("refunded", -9000, [])
    await _db.db.query("UPDATE refunds_due SET sent_at = now() - interval '1 year' WHERE id = $1", [refund["request"]["body"]["refundId"]])
    awaiting = await money.read(api, parent)
    assert awaiting["pendingCount"] == 1
    [wait] = awaiting["pending"]
    assert (wait["state"], wait["amountCents"], wait["method"]) == ("sent", 9000, "cash")
    assert wait["label"].startswith("Alex sent $90")
    assert [(a["key"], a["request"]["path"]) for a in wait["actions"]] == [("gotIt", f"/v1/money/refunds/{refund['request']['body']['refundId']}/got-it")]
    assert wait["destination"] == {"kind": "lesson", "path": f"/b/{bid}"}
    got = await api.post(f"/v1/money/refunds/{refund['request']['body']['refundId']}/got-it", headers=await on_the_phone(parent), json={})
    assert got.status_code == 200, got.text[:200]
    after = await money.read(api, parent)
    assert after["pending"] == []
    assert [(r["state"], r["amountCents"], r["actions"]) for r in await money.completed(api, parent) if r["id"] == wait["id"]] == [("refunded", 9000, [])]


async def test_direct_event_refund_leaves_the_order_intact(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    event = await world.camp(
        teacher,
        title="Junior Camp",
        audience="juniors",
        ageMin=8,
        ageMax=14,
        capacity=10,
        methods=["venmo"],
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
    rids = [r["id"] for r in signed.json()["registrations"]]
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    coach = await on_the_phone(teacher)
    snap = next(row for row in (await money.read(api, teacher))["pending"] if row["kind"] == "order")["actions"][0]["request"]["body"]["ledgerSnapshot"]
    settled = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=coach, json={"method": "venmo", "ledgerSnapshot": snap})
    assert settled.status_code == 200, settled.text[:200]
    cancelled = await api.post(f"/v1/host/events/{event['event']['id']}/cancel", headers=keyed(coach), json={"reasonKey": "weather"})
    assert cancelled.status_code == 200, cancelled.text[:300]
    pending = (await money.read(api, teacher))["pending"]
    assert len(pending) == 2
    assert all(
        row["kind"] == "registration" and row["amountCents"] == -24000 and row["actions"][0]["request"]["path"].endswith("/refund-sent") for row in pending
    )
    acts = {row["ref"]: row["actions"][0] for row in pending}
    crossed = await api.post(f"/v1/host/registrations/{rids[0]}/refund-sent", headers=coach, json={"refundId": acts[rids[1]]["request"]["body"]["refundId"]})
    assert crossed.status_code == 200, crossed.text[:200]
    assert crossed.json().get("sent") is False
    first = await api.post(f"/v1/host/registrations/{rids[0]}/refund-sent", headers=coach, json={"refundId": acts[rids[0]]["request"]["body"]["refundId"]})
    assert first.json().get("sent") is True
    assert [row["ref"] for row in (await money.read(api, teacher))["pending"]] == [rids[1]]
    payer = (await money.read(api, parent))["pending"]
    assert sorted((row["ref"], row["amountCents"]) for row in payer) == sorted([(rids[0], 24000), (rids[1], 24000)])
    assert sorted(row["state"] for row in payer) == ["due", "sent"]
    assert payer[0]["destination"] == {"kind": "event", "path": f"/r/{rids[0]}"}
    got = await api.post(f"/v1/money/refunds/{acts[rids[0]]['request']['body']['refundId']}/got-it", headers=await on_the_phone(parent), json={})
    assert got.status_code == 200, got.text[:200]
    done = await money.completed(api, parent)
    assert len(done) == 2
    assert (order_id, -48000) in [(row["ref"], row["amountCents"]) for row in done if row["kind"] == "order"]
    assert (rids[0], 24000) in [(row["ref"], row["amountCents"]) for row in done if row["kind"] == "registration" and row["state"] == "refunded"]


async def test_legacy_refunds_need_no_confirmation(api: httpx.AsyncClient) -> None:
    teacher, parent, mia, leo = await _family()
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="all")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[mia["id"], leo["id"]], method="cash")
    await people.started(batch["session"]["id"])
    order_id = made["order"]["id"]
    snap = (await money.read(api, teacher))["pending"][0]["actions"][0]["request"]["body"]["ledgerSnapshot"]
    settled = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=await on_the_phone(teacher), json={"method": "cash", "ledgerSnapshot": snap})
    assert settled.status_code == 200, settled.text[:200]
    [first, second] = made["bookings"]
    await _db.db.query(
        "INSERT INTO refunds_due (id, provider_id, booking_id, amount_cents, method, reason, sent_at) VALUES "
        "('rfd_legacy_1', $1, $2, 2000, 'cash', 'Legacy refund', now()), ('rfd_legacy_2', $1, $3, 3000, 'cash', 'Legacy refund', now())",
        [teacher["providerId"], first["id"], second["id"]],
    )
    for person, cents in ((parent, 5000), (teacher, -5000)):
        seen = await money.read(api, person)
        assert seen["pending"] == []
        refunded = [row for month in seen["completed"] for row in month["rows"] if row["state"] == "refunded"]
        assert [(row["kind"], row["ref"], row["amountCents"], row["actions"]) for row in refunded] == [("order", order_id, cents, [])]
    assert refusal(await api.post("/v1/money/refunds/rfd_legacy_1/got-it", headers=await on_the_phone(parent), json={}))[0] == 404
