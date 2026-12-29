import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people


async def _detail(api: httpx.AsyncClient, person: dict, bid: str) -> dict:
    seen = await api.get(f"/v1/bookings/{bid}", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def _changed(api: httpx.AsyncClient, person: dict, bid: str, method: str) -> httpx.Response:
    return await api.put(f"/v1/bookings/{bid}/pay-method", headers=await on_the_phone(person), json={"method": method})


async def _two_started_lessons(api: httpx.AsyncClient, teacher: dict) -> tuple[dict, dict]:
    first = await money.lesson(teacher, startTime="08:00")
    second = await money.lesson(teacher, startTime="11:00")
    return first, second


async def test_change_method_lists_direct_ways_and_changes_one_booking(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    first, second = await _two_started_lessons(api, teacher)
    a = await people.book(api, parent, first["session"]["id"], playerIds=[noah["id"]], method="venmo")
    b = await people.book(api, parent, second["session"]["id"], playerIds=[leo["id"]], method="venmo")
    await people.started(first["session"]["id"])
    await people.started(second["session"]["id"])
    assert not any(action["key"] == "changeMethod" for row in (await money.read(api, parent))["pending"] for action in row["actions"])
    assert (await _detail(api, parent, a["booking"]["id"]))["changeMethod"] is None
    await _db.db.query(
        "UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [first["session"]["id"]]
    )
    await _db.db.query(
        "UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [second["session"]["id"]]
    )
    row = money.by_ref((await money.read(api, parent))["pending"], a["booking"]["id"])
    change = next(action for action in row["actions"] if action["key"] == "changeMethod")
    assert change["request"]["path"] == f"/v1/bookings/{a['booking']['id']}/pay-method"
    assert sorted(change["methods"]) == ["cash", "zelle"]
    detail = await _detail(api, parent, a["booking"]["id"])
    assert sorted(o["method"] for o in detail["changeMethod"]["options"] if o["method"] != "card") == ["cash", "zelle"]
    done = await _changed(api, parent, a["booking"]["id"], "cash")
    assert done.status_code == 200, done.text[:200]
    assert done.json()["booking"]["payMethod"] == "cash"
    methods = await _db.db.query("SELECT id, pay_method FROM bookings ORDER BY id")
    assert {m["id"]: m["pay_method"] for m in methods} == {a["booking"]["id"]: "cash", b["booking"]["id"]: "venmo"}
    kept = money.by_ref((await money.read(api, parent))["pending"], a["booking"]["id"])
    assert not any(action["key"] == "changeMethod" for action in kept["actions"])


async def test_change_method_withheld_where_it_does_not_apply(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [noah, leo] = await people.kids(parent)
    await people.connect_card(api, teacher)
    still = await money.lesson(teacher, startTime="08:00")
    claimed = await money.lesson(teacher, startTime="10:00")
    card = await money.lesson(teacher, startTime="12:00", methods=["card", "venmo", "cash"], cardTiming="at_booking")
    a = await people.book(api, parent, still["session"]["id"], playerIds=[noah["id"]], method="venmo")
    b = await people.book(api, parent, claimed["session"]["id"], playerIds=[leo["id"]], method="venmo")
    c = await people.book(api, parent, card["session"]["id"], playerIds=[noah["id"]], method="card")
    await _db.db.query("UPDATE payments SET status = 'canceled' WHERE booking_id = $1", [c["booking"]["id"]])
    await _db.db.query(
        "UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE id = $1",
        [c["booking"]["id"]],
    )
    for batch in (still, claimed, card):
        await people.started(batch["session"]["id"])
    await _db.db.query(
        "UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [claimed["session"]["id"]]
    )
    sent = await api.post(f"/v1/bookings/{b['booking']['id']}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code in (200, 400), sent.text[:200]
    await _db.db.query("UPDATE bookings SET sent_at = now(), sent_method = 'venmo', sent_cents = 9000 WHERE id = $1", [b["booking"]["id"]])
    rows = (await money.read(api, parent))["pending"]
    assert sorted(row["ref"] for row in rows) == sorted([a["booking"]["id"], b["booking"]["id"], c["booking"]["id"]])
    for row in rows:
        assert not any(action["key"] == "changeMethod" for action in row["actions"]), row["ref"]
    for bid in (a["booking"]["id"], b["booking"]["id"], c["booking"]["id"]):
        assert (await _detail(api, parent, bid))["changeMethod"] is None, bid
    await _db.db.query(
        "UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [still["session"]["id"]]
    )
    assert not any(action["key"] == "changeMethod" for row in (await money.read(api, teacher))["pending"] for action in row["actions"])


async def test_change_method_before_the_pay_window(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher)
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    bid = made["booking"]["id"]
    await _db.db.query(
        "UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [batch["session"]["id"]]
    )
    to_pay = await api.get("/v1/payments/to-pay", headers=await on_the_phone(parent))
    assert to_pay.status_code == 200, to_pay.text[:200]
    assert len(to_pay.json()["items"]) == 1
    detail = await _detail(api, parent, bid)
    row = (await money.read(api, parent))["pending"][0]
    change = next(action for action in row["actions"] if action["key"] == "changeMethod")
    assert sorted(change["methods"]) == sorted(o["method"] for o in detail["changeMethod"]["options"] if o["method"] != "card")
    assert money.action_keys((await money.read(api, teacher))["pending"][0]) == ["gotIt", "remind"]
    done = await _changed(api, parent, bid, "cash")
    assert done.status_code == 200, done.text[:200]
    assert done.json()["booking"]["payMethod"] == "cash"


async def test_free_booking_has_no_change_method(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher, priceCents=0, methods=[])
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": batch["session"]["id"], "playerIds": [kid["id"]]})
    assert made.status_code == 201, made.text[:200]
    bid = made.json()["booking"]["id"]
    await people.started(batch["session"]["id"])
    await _db.db.query("UPDATE bookings SET pay_method = 'venmo', payment_status = 'due' WHERE id = $1", [bid])
    detail = await _detail(api, parent, bid)
    assert detail["changeMethod"] is None or [o for o in detail["changeMethod"]["options"] if o["method"] != "card"] == []
    assert not any(action["key"] == "changeMethod" for row in (await money.read(api, parent))["pending"] for action in row["actions"])


async def test_offered_booking_has_no_change_method(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher)
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    bid = made["booking"]["id"]
    await people.started(batch["session"]["id"])
    await _db.db.query("UPDATE bookings SET status = 'offered', offer_expires_at = now() + interval '1 hour' WHERE id = $1", [bid])
    await _db.db.query(
        "UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [batch["session"]["id"]]
    )
    assert not any(action["key"] == "changeMethod" for row in (await money.read(api, parent))["pending"] for action in row["actions"])
    assert (await _detail(api, parent, bid))["changeMethod"] is None
    before = await _db.db.query("SELECT pay_method FROM bookings WHERE id = $1", [bid])
    denied = await _changed(api, parent, bid, "cash")
    assert denied.status_code in (400, 409), denied.text[:200]
    assert (await _db.db.query("SELECT pay_method FROM bookings WHERE id = $1", [bid])) == before


@pytest.mark.parametrize(
    "status,offered",
    [
        ("confirmed", True),
        ("attended", True),
        ("no_show", True),
        ("late_cancelled", True),
        ("offered", False),
        ("held", False),
        ("invited", False),
        ("cancelled", False),
        ("expired", False),
    ],
)
async def test_change_method_status_eligibility(api: httpx.AsyncClient, status: str, offered: bool) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher)
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    bid = made["booking"]["id"]
    await _db.db.query("UPDATE bookings SET status = $2 WHERE id = $1", [bid, status])
    await _db.db.query(
        "UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [batch["session"]["id"]]
    )
    detail = await _detail(api, parent, bid)
    assert (detail["changeMethod"] is not None) == offered, status
    if offered:
        assert sorted(o["method"] for o in detail["changeMethod"]["options"] if o["method"] != "card") == ["cash", "zelle"], status
        done = await _changed(api, parent, bid, "cash")
        assert done.status_code == 200, done.text[:200]
        assert done.json()["booking"]["payMethod"] == "cash", status
    else:
        before = await _db.db.query("SELECT pay_method FROM bookings WHERE id = $1", [bid])
        denied = await _changed(api, parent, bid, "cash")
        assert denied.status_code in (400, 409, 422), denied.text[:200]
        assert (await _db.db.query("SELECT pay_method FROM bookings WHERE id = $1", [bid])) == before
