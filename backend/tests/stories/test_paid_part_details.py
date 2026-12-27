from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.test_camp_whole_fee import _camp, _coach, _family, _order_signup
from tests.stories.test_move_requests import _coach as _class_coach
from tests.stories.test_move_requests import _family as _class_family
from tests.stories.test_move_requests import _session_ids
from tests.stories.test_offered_buttons_work import _press
from tests.stories.test_pay_after_the_lesson import _booked

OWN = {"camp": ("registration", "/v1/registrations", "/v1/host/registrations"), "class": ("booking", "/v1/bookings", "/v1/coach/bookings")}
EACH = {"camp": 15000, "class": 3000}


async def _two_children(api: httpx.AsyncClient, kind: str) -> tuple[dict[str, str], dict[str, str], str, str, str]:
    if kind == "camp":
        coach = await _coach(api)
        parent, noah, leo = await _family(api)
        event_id, option_id = await _camp(api, coach, 30, 33, methods=["card", "venmo", "cash"])
        first, second = await _order_signup(api, parent, event_id, option_id, noah, leo, method="venmo")
        [order] = await db.db.query("SELECT DISTINCT order_id AS id FROM event_registrations")
        return coach, parent, first, second, order["id"]
    teacher, coach = await _class_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'alexcoach'")
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=3000, methods=["card", "venmo", "cash"], audience="juniors", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    _, parent, noah, leo = await _class_family(api)
    made = await api.post("/v1/bookings", headers=keyed(parent), json={"sessionId": session_id, "playerIds": [noah, leo], "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    rows = await db.db.query("SELECT id, order_id FROM bookings ORDER BY player_name DESC")
    return coach, parent, rows[0]["id"], rows[1]["id"], rows[0]["order_id"]


async def _paid(api: httpx.AsyncClient, coach: dict[str, str], kind: str, ref: str, method: str) -> None:
    done = await api.post(f"{OWN[kind][2]}/{ref}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": method})
    assert done.is_success, done.text[:300]


async def _rows(api: httpx.AsyncClient, who: dict[str, str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    ledger = (await api.get("/v1/money/ledger", headers=who)).json()
    return ledger["pending"], [row for month in ledger["completed"] for row in month["rows"] if not row["refund"]]


async def _names_its_own(api: httpx.AsyncClient, who: dict[str, str], kind: str, row: dict[str, Any], ref: str, name: str) -> None:
    assert (row["kind"], row["ref"], row["childrenText"], abs(row["amountCents"])) == (OWN[kind][0], ref, name, EACH[kind])
    page = (await api.get(f"{OWN[kind][1]}/{ref}", headers=who)).json()
    assert page[OWN[kind][0]]["playerName"].startswith(name)


@pytest.mark.parametrize("how", ["cash", "reported"])
@pytest.mark.parametrize("kind", ["camp", "class"])
async def test_the_paid_row_of_one_child_opens_that_child(api: httpx.AsyncClient, database: db.Db, kind: str, how: str) -> None:
    coach, parent, noah, leo, order_id = await _two_children(api, kind)
    if how == "reported":
        sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
        assert sent.is_success, sent.text[:300]
    await _paid(api, coach, kind, noah, "cash" if how == "cash" else "venmo")
    for who in (parent, coach):
        [waiting], [done] = await _rows(api, who)
        await _names_its_own(api, who, kind, waiting, leo, "Leo")
        await _names_its_own(api, who, kind, done, noah, "Noah")


@pytest.mark.parametrize("second", ["cash", "venmo"])
@pytest.mark.parametrize("kind", ["camp", "class"])
async def test_a_bill_paid_in_two_steps_is_one_row(api: httpx.AsyncClient, database: db.Db, kind: str, second: str) -> None:
    coach, parent, noah, leo, order_id = await _two_children(api, kind)
    await _paid(api, coach, kind, noah, "cash")
    await _paid(api, coach, kind, leo, second)
    for who in (parent, coach):
        waiting, [done] = await _rows(api, who)
        assert waiting == []
        assert (done["kind"], done["ref"], done["childrenText"], abs(done["amountCents"])) == ("order", order_id, "Noah and Leo", 2 * EACH[kind])
        page = (await api.get(f"/v1/orders/{order_id}/payment", headers=who)).json()
        assert (page["status"], page["playersText"], page["amountCents"]) == ("paid", "Noah and Leo", 2 * EACH[kind])


@pytest.mark.parametrize("other", ["pays by card", "cancels for free"])
@pytest.mark.parametrize("kind", ["camp", "class"])
async def test_each_row_stands_for_itself(api: httpx.AsyncClient, database: db.Db, kind: str, other: str) -> None:
    coach, parent, noah, leo, _ = await _two_children(api, kind)
    if other == "cancels for free":
        gone = await api.post(f"{OWN[kind][1]}/{leo}/cancel", headers=keyed(parent), json={"reasonKey": "sick"} if kind == "class" else {})
        assert gone.is_success, gone.text[:300]
    await _paid(api, coach, kind, noah, "cash")
    if other == "pays by card":
        page = await api.post(f"{OWN[kind][1]}/{leo}/pay-balance", headers=keyed(parent), json={})
        assert page.is_success, page.text[:300]
        await api.post("/api/dev/simulate", json={"action": "checkout", "id": page.json()["checkoutUrl"].split("id=")[1].split("&")[0]})
    for who in (parent, coach):
        waiting, done = await _rows(api, who)
        assert waiting == []
        assert sorted((row["kind"], row["ref"]) for row in done) == sorted((OWN[kind][0], ref) for ref in ((noah, leo) if other == "pays by card" else (noah,)))
        [mine] = [row for row in done if row["ref"] == noah]
        await _names_its_own(api, who, kind, mine, noah, "Noah")


@pytest.mark.parametrize("key", ["changePaid", "markNotPaid"])
@pytest.mark.parametrize("kind", ["camp", "class"])
async def test_a_fix_changes_only_the_child_on_the_row(api: httpx.AsyncClient, database: db.Db, kind: str, key: str) -> None:
    coach, _, noah, leo, _ = await _two_children(api, kind)
    await _paid(api, coach, kind, noah, "cash")
    table = "event_registrations" if kind == "camp" else "bookings"

    async def bills() -> dict[str, tuple[str, str | None]]:
        rows = await db.db.query(f"SELECT id, payment_status AS p, pay_method AS m FROM {table}")
        return {row["id"]: (row["p"], row["m"]) for row in rows}

    before = await bills()
    [done] = (await _rows(api, coach))[1]
    action = next(a for a in done["actions"] if a["key"] == key)
    if key == "changePaid":
        action["request"]["body"] = {**action["request"]["body"], "method": "venmo"}
    pressed = await _press(api, coach, action)
    assert pressed.is_success, pressed.text[:300]
    after = await bills()
    assert after[leo] == before[leo] == ("due", "venmo")
    assert after[noah] == (("paid_external", "venmo") if key == "changePaid" else ("due", "cash"))
    [[receipts]] = [[row["n"] for row in await db.db.query("SELECT sum(amount_cents)::int AS n FROM outside_receipts")]]
    assert receipts == (EACH[kind] if key == "changePaid" else 0)


async def test_two_of_three_children_keep_their_own_sum(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, _, [leo, mia, noah] = await _booked(api, 3)
    for ref in (noah, leo):
        await _paid(api, coach, "class", ref, "venmo")
    for who in (parent, coach):
        [waiting], [done] = await _rows(api, who)
        assert (waiting["ref"], waiting["childrenText"]) == (mia, "Mia")
        assert (done["kind"], sorted(done["covers"]), done["childrenText"]) == ("booking", sorted([noah, leo]), "Noah and Leo")
        assert abs(done["amountCents"]) == 2 * abs(waiting["amountCents"])
        assert done["actions"] == []
