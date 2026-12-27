import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_claim_one_answer import _camp, _coach, _drop_first_day, _family, _reported_order


async def _direct(api: httpx.AsyncClient, parent: dict[str, str], reg_id: str) -> dict | None:
    page = await api.get(f"/v1/registrations/{reg_id}", headers=keyed(parent))
    assert page.status_code == 200, page.text[:200]
    return page.json().get("refundDirect")


async def _sent_view(api: httpx.AsyncClient, parent: dict[str, str], reg_id: str) -> dict | None:
    page = await api.get(f"/v1/registrations/{reg_id}", headers=keyed(parent))
    assert page.status_code == 200, page.text[:200]
    return page.json().get("refundSent")


async def test_cancelled_day_sums_refunds_over_both_pages(api: httpx.AsyncClient) -> None:
    coach, parent, _event, _order, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, _event)
    for rid, back in ((noah, 7500), (leo, 15000)):
        got = await api.post(f"/v1/host/registrations/{rid}/mark-paid", headers=keyed(coach), json={})
        assert got.is_success, got.text[:300]
        assert (await _direct(api, parent, noah) or {}).get("amountCents") == back
    assert (await _direct(api, parent, leo) or {}).get("amountCents") == 15000
    for rid in (noah, leo):
        marked = await api.post(f"/v1/host/registrations/{rid}/refund-sent", headers=keyed(coach), json={})
        assert marked.is_success, marked.text[:300]
    assert (await _sent_view(api, parent, noah) or {}).get("amountCents") == 15000
    assert (await _sent_view(api, parent, leo) or {}).get("amountCents") == 15000


async def test_one_child_refund_shows_that_amount(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 10, 13, methods=["card", "venmo", "zelle"])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, leo] = [r["id"] for r in made.json()["registrations"]]
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah])
    sent = await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    cancel = await api.post(f"/v1/registrations/{noah}/days/{day['id']}/cancel", headers=keyed(parent))
    assert cancel.is_success, cancel.text[:300]
    got = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={})
    assert got.is_success, got.text[:300]
    assert (await _direct(api, parent, noah) or {}).get("amountCents") == 7500
    assert (await _direct(api, parent, leo) or {}).get("amountCents") == 7500


async def test_single_child_refund_unchanged(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = made.json()["registrations"]
    sent = await api.post(f"/v1/registrations/{reg['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    await _drop_first_day(api, coach, event_id)
    got = await api.post(f"/v1/host/registrations/{reg['id']}/mark-paid", headers=keyed(coach), json={})
    assert got.is_success, got.text[:300]
    assert (await _direct(api, parent, reg["id"]) or {}).get("amountCents") == 7500
