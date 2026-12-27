from typing import Any

import httpx
import pytest

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_order_payment import _card_coach, _dave_family
from tests.stories.test_order_payment_day_move import _camp


async def _rows(api: httpx.AsyncClient, coach: dict[str, str], event_id: str) -> dict[str, Any]:
    seen = await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    return {row["playerName"]: row for row in seen.json()["items"]}


async def _mark(api: httpx.AsyncClient, coach: dict[str, str], reg: str, body: dict[str, Any]) -> httpx.Response:
    return await api.post(f"/v1/host/registrations/{reg}/mark-paid", headers=keyed(coach), json=body)


async def _give_up(api: httpx.AsyncClient, dave: dict[str, str], reg: str, day: str) -> None:
    look = await api.get(f"/v1/registrations/{reg}/days/{day}/cancel-preview", headers=dave)
    assert look.status_code == 200, look.text[:300]
    version = look.json()["cancelQuote"]["version"]
    gone = await api.post(f"/v1/registrations/{reg}/days/{day}/cancel", headers=keyed(dave), json={"version": version, "reasonKey": "sick"})
    assert gone.is_success, gone.text[:300]


async def _received(reg: str) -> list[int]:
    return [row["cents"] for row in await db.db.query("SELECT amount_cents AS cents FROM outside_receipts WHERE registration_id = $1", [reg])]


async def _unpaid(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, str, list[str]]:
    coach = await _card_coach(api)
    event_id, option_id, days = await _camp(api, coach, 3)
    _parent, noah, _leo, dave = await _dave_family(api)
    entry = {"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"}
    made = await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(dave), json=entry)
    assert made.status_code == 201, made.text[:300]
    return coach, dave, event_id, made.json()["registrations"][0]["id"], days


async def test_a_bill_that_changed_under_the_question_is_never_taken_as_paid(api: httpx.AsyncClient) -> None:
    coach, dave, event_id, reg, days = await _unpaid(api)
    old = (await _rows(api, coach, event_id))["Noah Kim"]
    assert old["gotItCents"] == 15000 and "$150" in old["markPaidConfirm"]
    await _give_up(api, dave, reg, days[2])
    stale = await _mark(api, coach, reg, {"method": "venmo", "seenCents": old["gotItCents"]})
    assert (stale.status_code, stale.json()["error"]["message"]) == (409, "The amount changed to $125."), stale.text[:300]
    assert stale.json()["error"]["details"]["reason"] == "amount_changed"
    assert await _received(reg) == []
    now = (await _rows(api, coach, event_id))["Noah Kim"]
    assert now["gotItCents"] == 12500 and "$125" in now["markPaidConfirm"] and now["actions"]["markPaid"]
    taken = await _mark(api, coach, reg, {"method": "venmo", "seenCents": now["gotItCents"]})
    assert taken.status_code == 200, taken.text[:300]
    assert await _received(reg) == [12500]


@pytest.mark.parametrize("told", [False, True], ids=["nothing reported", "the family tapped I paid"])
async def test_the_shown_sum_is_taken_at_once_when_nothing_changed(api: httpx.AsyncClient, told: bool) -> None:
    coach, dave, event_id, reg, _days = await _unpaid(api)
    if told:
        sent = await api.post(f"/v1/registrations/{reg}/mark-sent", headers=keyed(dave), json={"method": "venmo"})
        assert sent.is_success, sent.text[:300]
    row = (await _rows(api, coach, event_id))["Noah Kim"]
    taken = await _mark(api, coach, reg, {"method": "venmo", "seenCents": row["gotItCents"]})
    assert taken.status_code == 200, taken.text[:300]
    assert await _received(reg) == [15000]


async def test_a_day_given_up_after_i_paid_asks_with_what_is_still_owed(api: httpx.AsyncClient) -> None:
    coach, dave, event_id, reg, days = await _unpaid(api)
    assert (await api.post(f"/v1/registrations/{reg}/mark-sent", headers=keyed(dave), json={"method": "venmo"})).is_success
    await _give_up(api, dave, reg, days[2])
    row = (await _rows(api, coach, event_id))["Noah Kim"]
    taken = await _mark(api, coach, reg, {"method": "venmo", "seenCents": row["gotItCents"]})
    assert taken.status_code == 200, taken.text[:300]
    due = await db.db.query("SELECT amount_cents AS cents FROM refunds_due WHERE registration_id = $1", [reg])
    assert sum(await _received(reg)) - sum(row["cents"] for row in due) == 12500
