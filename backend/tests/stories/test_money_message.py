import base64
import re

import httpx

from app.core import db as _db
from app.domains.payments.service.ledger_rows import distinct_person
from app.domains.payments.service.message_ref import MESSAGE_REF_TTL_MS, check_message_ref, issue_message_ref
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, str]:
    teacher = await money.coach()
    parent = await world.player("Maya Chen")
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=6000, methods=["venmo"], audience="all", title="Clinic")
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": batch["session"]["id"], "method": "venmo"})
    assert made.status_code == 201, made.text[:200]
    bid = made.json()["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    return teacher, parent, bid


async def _threads() -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM conversations")
    return row["n"]


async def _ref(api: httpx.AsyncClient, person: dict, what: str) -> str:
    seen = await api.get("/v1/money/ledger", headers=await on_the_phone(person), params={"timezone": "America/Los_Angeles", "messageRefs": "true"})
    assert seen.status_code == 200, seen.text[:200]
    rows = [row for month in seen.json()["completed"] for row in month["rows"]] + seen.json()["pending"]
    row = next(row for row in rows if row["what"] == what)
    assert row.get("messageRef"), f"no ref for {what}"
    return row["messageRef"]


async def test_refs_only_on_request_and_name_no_one(api: httpx.AsyncClient) -> None:
    teacher, parent, _ = await _world(api)
    for person, other in ((teacher, parent), (parent, teacher)):
        headers = await on_the_phone(person)
        plain = await api.get("/v1/money/ledger", headers=headers, params={"timezone": "America/Los_Angeles"})
        assert plain.status_code == 200, plain.text[:200]
        assert "messageRef" not in plain.text
        asked = await api.get("/v1/money/ledger", headers=headers, params={"timezone": "America/Los_Angeles", "messageRefs": "true"})
        assert asked.status_code == 200, asked.text[:200]
        rows = [row for month in asked.json()["completed"] for row in month["rows"]] + asked.json()["pending"]
        assert rows
        for row in rows:
            assert isinstance(row["messageRef"], str)
            payload = base64.urlsafe_b64decode(row["messageRef"].split(".")[0] + "==").decode("utf8")
            assert other["userId"].replace("usr_", "") not in payload
            assert person["userId"] in payload
        assert other["userId"] not in asked.text


async def test_gone_row_ref_starts_nothing(api: httpx.AsyncClient) -> None:
    teacher, _, bid = await _world(api)
    ref = await _ref(api, teacher, "Clinic")
    before = await _threads()
    paid = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=await on_the_phone(teacher), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:200]
    gone = await api.post("/v1/money/messages", headers=await on_the_phone(teacher), json={"messageRef": ref})
    assert gone.status_code == 404, gone.text[:200]
    assert (await _threads()) == before


async def test_expired_ref_asks_for_refresh(api: httpx.AsyncClient) -> None:
    teacher, _, _ = await _world(api)
    ref = await _ref(api, teacher, "Clinic")
    before = await _threads()
    old = issue_message_ref({"viewer": teacher["userId"], "rowId": "pending:booking:b1:receive", "before": None, "timezone": "America/Los_Angeles"}, 1_000)
    gone = await api.post("/v1/money/messages", headers=await on_the_phone(teacher), json={"messageRef": old})
    assert gone.status_code == 409, gone.text[:200]
    assert gone.json()["error"]["details"]["reason"] == "message_ref_expired"
    assert (await _threads()) == before
    assert ref


async def test_blocked_person_starts_nothing(api: httpx.AsyncClient) -> None:
    teacher, parent, _ = await _world(api)
    ref = await _ref(api, parent, "Clinic")
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teacher["userId"], parent["userId"]])
    before = await _threads()
    denied = await api.post("/v1/money/messages", headers=await on_the_phone(parent), json={"messageRef": ref})
    assert denied.status_code == 403, denied.text[:200]
    assert (await _threads()) == before


async def test_distinct_person_rule() -> None:
    assert distinct_person(["usr_a"]) == "usr_a"
    assert distinct_person(["usr_a", "usr_a"]) == "usr_a"
    assert distinct_person(["usr_a", "usr_b"]) is None
    assert distinct_person(["usr_a", ""]) is None
    assert distinct_person([""]) is None
    assert distinct_person([]) is None


async def test_ref_issue_and_check_rules() -> None:
    claim = {"viewer": "usr_1", "rowId": "pending:booking:b1:receive", "before": None, "timezone": "America/Los_Angeles"}
    ref = issue_message_ref(claim, 1_000)
    assert check_message_ref(ref, "usr_1", 1_000 + MESSAGE_REF_TTL_MS - 1) == {"kind": "ok", "claim": claim}
    assert check_message_ref(ref, "usr_1", 1_000 + MESSAGE_REF_TTL_MS) == {"kind": "expired"}
    assert check_message_ref(ref, "usr_2", 1_500) == {"kind": "invalid"}
    dated = issue_message_ref({**claim, "before": "2026-11"}, 1_000)
    assert check_message_ref(dated, "usr_1", 1_500) == {"kind": "ok", "claim": {**claim, "before": "2026-11"}}


async def _order_world(api: httpx.AsyncClient) -> tuple[dict, dict, str]:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=9000, methods=["venmo"], audience="all", title="Junior clinic")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[noah["id"], leo["id"]], method="venmo")
    await people.started(batch["session"]["id"])
    return teacher, parent, made["order"]["id"]


async def _settle_order(api: httpx.AsyncClient, teacher: dict, order_id: str) -> None:
    snap = next(row for row in (await money.read(api, teacher))["pending"] if row["kind"] == "order")["actions"][0]["request"]["body"]["ledgerSnapshot"]
    done = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=await on_the_phone(teacher), json={"method": "venmo", "ledgerSnapshot": snap})
    assert done.status_code == 200, done.text[:200]


async def test_grouped_order_refs_share_one_conversation(api: httpx.AsyncClient) -> None:
    teacher, parent, order_id = await _order_world(api)
    coach_ref = await _ref(api, teacher, "Junior clinic")
    dave_ref = await _ref(api, parent, "Junior clinic")
    before = await _threads()
    a = await api.post("/v1/money/messages", headers=await on_the_phone(teacher), json={"messageRef": coach_ref})
    assert a.status_code == 200, a.text[:200]
    b = await api.post("/v1/money/messages", headers=await on_the_phone(parent), json={"messageRef": dave_ref})
    assert b.status_code == 200, b.text[:200]
    assert a.json()["threadId"] == b.json()["threadId"]
    assert (await _threads()) == before
    await _settle_order(api, teacher, order_id)
    for person in (teacher, parent):
        seen = await api.get("/v1/money/ledger", headers=await on_the_phone(person), params={"timezone": "America/Los_Angeles", "messageRefs": "true"})
        done = [row for month in seen.json()["completed"] for row in month["rows"] if row["kind"] == "order" and row["id"].startswith("outside:")]
        assert done
        for row in done:
            assert row.get("messageRef")
            said = await api.post("/v1/money/messages", headers=await on_the_phone(person), json={"messageRef": row["messageRef"]})
            assert said.status_code == 200, said.text[:200]
            assert said.json()["threadId"] == a.json()["threadId"]


async def test_mixed_order_has_no_ref_and_forged_is_refused(api: httpx.AsyncClient) -> None:
    teacher, _parent, order_id = await _order_world(api)
    [member] = await _db.db.query("SELECT id FROM bookings WHERE order_id = $1 ORDER BY order_position LIMIT 1 OFFSET 1", [order_id])
    eve = await world.player("Eve Park")
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [member["id"], eve["userId"]])
    seen = await api.get("/v1/money/ledger", headers=await on_the_phone(teacher), params={"timezone": "America/Los_Angeles", "messageRefs": "true"})
    row = next(row for row in seen.json()["pending"] if row["kind"] == "order")
    assert "messageRef" not in row
    before = await _threads()
    forged = issue_message_ref({"viewer": teacher["userId"], "rowId": row["id"], "before": None, "timezone": "America/Los_Angeles"})
    denied = await api.post("/v1/money/messages", headers=await on_the_phone(teacher), json={"messageRef": forged})
    assert denied.status_code == 404, denied.text[:200]
    await _settle_order(api, teacher, order_id)
    again = await api.get("/v1/money/ledger", headers=await on_the_phone(teacher), params={"timezone": "America/Los_Angeles", "messageRefs": "true"})
    done = [r for month in again.json()["completed"] for r in month["rows"] if r["kind"] == "order" and r["id"].startswith("outside:")]
    assert done
    for r in done:
        assert "messageRef" not in r
        forged = issue_message_ref({"viewer": teacher["userId"], "rowId": r["id"], "before": None, "timezone": "America/Los_Angeles"})
        denied = await api.post("/v1/money/messages", headers=await on_the_phone(teacher), json={"messageRef": forged})
        assert denied.status_code == 404, denied.text[:200]
    assert (await _threads()) == before


async def test_self_rows_have_no_ref(api: httpx.AsyncClient) -> None:
    teacher, parent, _ = await _order_world(api)
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE booked_by_user_id = $1", [parent["userId"], teacher["userId"]])
    seen = await api.get("/v1/money/ledger", headers=await on_the_phone(teacher), params={"timezone": "America/Los_Angeles", "messageRefs": "true"})
    rows = [row for month in seen.json()["completed"] for row in month["rows"]] + seen.json()["pending"]
    rows = [row for row in rows if row["kind"] in ("order", "booking")]
    assert rows
    before = await _threads()
    for row in rows:
        assert "messageRef" not in row, row["id"]
        forged = issue_message_ref({"viewer": teacher["userId"], "rowId": row["id"], "before": None, "timezone": "America/Los_Angeles"})
        denied = await api.post("/v1/money/messages", headers=await on_the_phone(teacher), json={"messageRef": forged})
        assert denied.status_code == 404, denied.text[:200]
    assert (await _threads()) == before


async def test_purchase_and_payment_rows_have_no_ref(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await people.connect_card(api, teacher)
    parent = await world.player("Pat Parent")
    saved = await api.post(
        "/v1/coach/packages",
        headers=await on_the_phone(teacher),
        json={"name": "One private lesson", "credits": 1, "priceCents": 9000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert saved.status_code in (200, 201), saved.text[:200]
    bought = await api.post(f"/v1/packages/{saved.json()['id']}/purchases", headers=await on_the_phone(parent), json={"method": "card"})
    assert bought.status_code in (200, 201), bought.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", bought.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:200]
    before = await _threads()

    async def check(kinds: set[str]) -> None:
        seen_kinds = set()
        for person in (teacher, parent):
            seen = await api.get("/v1/money/ledger", headers=await on_the_phone(person), params={"timezone": "America/Los_Angeles", "messageRefs": "true"})
            for row in [r for month in seen.json()["completed"] for r in month["rows"]] + seen.json()["pending"]:
                if row["kind"] in ("purchase", "payment"):
                    seen_kinds.add(row["kind"])
                    assert "messageRef" not in row, row["id"]
                    forged = issue_message_ref({"viewer": person["userId"], "rowId": row["id"], "before": None, "timezone": "America/Los_Angeles"})
                    denied = await api.post("/v1/money/messages", headers=await on_the_phone(person), json={"messageRef": forged})
                    assert denied.status_code == 404, denied.text[:200]
        assert seen_kinds == kinds

    await check({"purchase"})
    await _db.db.query("UPDATE payments SET package_purchase_id = NULL WHERE package_purchase_id IS NOT NULL")
    await check({"payment"})
    assert (await _threads()) == before
