import re

import httpx
import pytest

from app.core import db
from app.shared.format import format_money
from tests.stories.conftest import keyed
from tests.stories.test_camp_whole_fee import _camp, _cancel, _coach, _family, _order_signup, _preview
from tests.stories.test_tournament_late_fee import _signup_both, _tourney


async def _left(api: httpx.AsyncClient, parent: dict[str, str]) -> int:
    rows = (await api.get("/v1/money/ledger", headers=parent)).json()["pending"]
    return -sum(row["amountCents"] for row in rows if row["state"] == "due" and row["amountCents"] < 0)


async def _report(api: httpx.AsyncClient, parent: dict[str, str], reg_id: str) -> None:
    [order] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [reg_id])
    sent = await api.post(f"/v1/orders/{order['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]


def _ways(money: dict) -> dict[str, int]:
    return {line["way"]: line["priceCents"] for line in money["back"]["lines"]}


def _said(message: str) -> int:
    found = re.search(r"(\$[\d,.]+) is left to pay", message)
    return round(float(found.group(1).strip("$").replace(",", "")) * 100) if found else 0


@pytest.mark.parametrize(("first_in", "fee", "off"), [(5, 7500, 7500), (30, 0, 15000)])
async def test_leo_leaves_the_camp_and_the_question_names_the_whole_bill(api: httpx.AsyncClient, first_in: int, fee: int, off: int) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, first_in, first_in + 3, methods=["card", "venmo"])
    await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, method="venmo")
    quote = await _preview(api, parent, event_id, [leo_id])
    money = quote["players"][0]["money"]
    assert (money["owedCents"], money["lateFeeCents"], _ways(money), money["remainingBillCents"]) == (15000, fee, {"off_bill": off}, 15000 + fee)
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert _said(done.json()["message"]) == 15000 + fee == await _left(api, parent)
    quote = await _preview(api, parent, event_id, [noah_id])
    money = quote["players"][0]["money"]
    assert (_ways(money), money["remainingBillCents"]) == ({"off_bill": off}, 2 * fee or None)
    done = await _cancel(api, parent, event_id, [noah_id], quote["version"])
    assert _said(done.json()["message"]) == 2 * fee == await _left(api, parent)


@pytest.mark.parametrize(("first_in", "fee"), [(5, 3750), (30, 0)])
async def test_one_day_for_leo_names_what_the_family_still_pays(api: httpx.AsyncClient, first_in: int, fee: int) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, first_in, first_in + 3, methods=["card", "venmo"])
    await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, method="venmo")
    [day, *_] = [row["id"] for row in await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])]
    both = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day})
    assert both.json()["together"]["remainingBillCents"] == 15000 + 2 * fee
    assert [p["money"]["remainingBillCents"] for p in both.json()["players"]] == [22500 + fee, 22500 + fee]
    asked = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day, "playerIds": [leo_id]})
    [player] = asked.json()["players"]
    assert (player["money"]["remainingBillCents"], _ways(player["money"])) == (22500 + fee, {"off_bill": 7500 - fee})
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": day, "playerIds": [leo_id], "version": asked.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    assert _said(done.json()["message"]) == 22500 + fee == await _left(api, parent)


@pytest.mark.parametrize(("first_in", "back"), [(5, 7500), (30, 15000)])
async def test_a_reported_bill_is_never_counted_twice(api: httpx.AsyncClient, first_in: int, back: int) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, first_in, first_in + 3, methods=["card", "venmo"])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, method="venmo")
    await _report(api, parent, noah)
    both = await _preview(api, parent, event_id, [noah_id, leo_id])
    assert (_ways(both["together"]), both["together"]["back"]["totalCents"]) == ({"if_arrived": back}, 2 * back)
    assert (both["together"]["reportedCents"], both["together"]["remainingBillCents"]) == (30000, None)
    quote = await _preview(api, parent, event_id, [leo_id])
    money = quote["players"][0]["money"]
    assert (_ways(money), money["back"]["totalCents"], money["reportedCents"], money["remainingBillCents"]) == ({"if_arrived": back}, back, 15000, None)
    [day, *_] = [row["id"] for row in await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])]
    asked = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day, "playerIds": [leo_id]})
    money = asked.json()["players"][0]["money"]
    assert (_ways(money), money["remainingBillCents"]) == ({"if_arrived": back // 2}, None)
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert "left to pay" not in done.json()["message"]
    assert await _left(api, parent) == 0


async def test_one_report_and_one_open_bill_ask_only_for_the_open_one(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, method="venmo")
    sent = await api.post(f"/v1/registrations/{noah}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    quote = await _preview(api, parent, event_id, [leo_id])
    assert quote["players"][0]["money"]["remainingBillCents"] == 7500
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert _said(done.json()["message"]) == 7500 == await _left(api, parent)


async def test_a_tournament_names_the_whole_bill_too(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5)
    await _signup_both(api, parent, event_id, option_id, noah_id, leo_id)
    quote = await _preview(api, parent, event_id, [leo_id])
    money = quote["players"][0]["money"]
    assert (money["owedCents"], money["lateFeeCents"], _ways(money), money["remainingBillCents"]) == (3000, 1500, {"off_bill": 1500}, 4500)
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert _said(done.json()["message"]) == 4500 == await _left(api, parent)
    assert format_money(4500) in done.json()["message"]


async def test_a_late_place_never_says_it_is_free(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, method="venmo")
    seen = (await api.get(f"/v1/registrations/{noah}", headers=parent)).json()["cancelTerms"]
    assert (seen["summary"], seen["rule"]) == ("Late fee $75. $75 comes off your bill.", "Cancelling now keeps $75.")
    await _report(api, parent, noah)
    seen = (await api.get(f"/v1/registrations/{noah}", headers=parent)).json()["cancelTerms"]
    assert seen["summary"] == "Late fee $75. Alex will check that your $150 arrived, then send $75 back."
    tournament, option = await _tourney(api, coach, 5)
    place, _other = await _signup_both(api, parent, tournament, option, noah_id, leo_id)
    seen = (await api.get(f"/v1/registrations/{place}", headers=parent)).json()["cancelTerms"]
    assert seen["summary"] == "Late fee $15. $15 comes off your bill."
    later, option = await _camp(api, coach, 30, 33, methods=["venmo"])
    early, _other = await _order_signup(api, parent, later, option, noah_id, leo_id, method="venmo")
    seen = (await api.get(f"/v1/registrations/{early}", headers=parent)).json()["cancelTerms"]
    assert (seen["summary"], seen["rule"]) == ("Cancel for free.", "Free to cancel.")


@pytest.mark.parametrize("paid_first", [False, True])
async def test_a_refund_names_only_the_days_it_was_paid_for(api: httpx.AsyncClient, paid_first: bool) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["card", "venmo"])
    _noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, method="venmo")
    [first, second] = await db.db.query("SELECT id, starts_at AS at FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])

    async def pay() -> None:
        opened = await api.post(f"/v1/registrations/{leo}/pay-balance", headers=keyed(parent))
        assert opened.is_success, opened.text[:300]
        payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"])
        assert payment
        await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment.group(1)})

    async def drop(day_id: str) -> None:
        asked = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day_id, "playerIds": [leo_id]})
        done = await api.post(
            "/v1/registrations/days/cancel",
            headers=keyed(parent),
            json={"dayId": day_id, "playerIds": [leo_id], "version": asked.json()["version"], "reasonKey": "sick"},
        )
        assert done.is_success, done.text[:300]

    if paid_first:
        await pay()
        await drop(first["id"])
    else:
        await drop(first["id"])
        await pay()
    quote = await _preview(api, parent, event_id, [leo_id])
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    rows = [row for month in (await api.get("/v1/money/ledger", headers=parent)).json()["completed"] for row in month["rows"]]
    said = sorted(row["forText"] for row in rows if row["amountText"].startswith("+"))
    name = {day["id"]: f"For {day['at']:%a}, {day['at']:%b} {day['at'].day}" for day in (first, second)}
    assert said == (sorted(name.values()) if paid_first else [name[second["id"]]])
