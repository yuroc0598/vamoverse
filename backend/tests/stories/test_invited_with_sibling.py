import re

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_camp_billed_freeze import _camp, _coach
from tests.stories.test_camp_invites import _connect


async def _invited_family(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], dict[str, str], str, str, str, str]:
    teacher, alex = await _coach(api)
    camp = await _camp(teacher)
    dave = await world.player("Dave Kim")
    noah, leo = await world.junior(dave, "Noah Kim", 2015), await world.junior(dave, "Leo Kim", 2017)
    phone = await on_the_phone(dave)
    await _connect(api, alex, phone, leo["id"])
    invited = await api.post(
        f"/v1/host/events/{camp['event']['id']}/options/{camp['options'][0]['id']}/invites", headers=keyed(alex), json={"playerId": leo["id"]}
    )
    assert invited.status_code == 201, invited.text[:300]
    return teacher, alex, phone, camp["event"]["id"], camp["options"][0]["id"], noah["id"], leo["id"]


@pytest.mark.parametrize("method", ["venmo", "card"])
async def test_an_invited_child_and_the_sibling_share_one_bill(api: httpx.AsyncClient, database: db.Db, method: str) -> None:
    _, alex, phone, event_id, option_id, noah, leo = await _invited_family(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"entries": [{"playerId": noah, "optionId": option_id}, {"playerId": leo, "optionId": option_id}], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    rows = await db.db.query(
        "SELECT player_id AS id, order_id AS bill, order_position AS place FROM event_registrations WHERE event_id = $1 ORDER BY order_position", [event_id]
    )
    assert [(r["id"], r["place"]) for r in rows] == [(noah, 0), (leo, 1)]
    [bill] = {r["bill"] for r in rows}
    assert bill
    if method == "card":
        payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)  # type: ignore[union-attr]
        assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})).is_success
    else:
        assert (await api.post(f"/v1/orders/{bill}/mark-sent", headers=keyed(phone), json={"method": "venmo"})).is_success
        assert (await api.post("/v1/coach/money/claim-answers", headers=keyed(alex), json={"orderId": bill, "got": True})).is_success
    states = await db.db.query("SELECT status, payment_status AS paid FROM event_registrations WHERE event_id = $1", [event_id])
    assert {(s["status"], s["paid"]) for s in states} == {("confirmed", "paid" if method == "card" else "paid_external")}
    shown = (await api.get(f"/v1/orders/{bill}/payment", headers=phone)).json()
    assert shown["amountCents"] == 30000 and {line["playersText"] for line in shown["lines"]} == {"Noah", "Leo"}
    todo = (await api.get("/v1/todo/thread", headers=phone)).json()
    assert [i["title"] for i in todo["open"] if "Summer Camp" in i["title"]] == []
