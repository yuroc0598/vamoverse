import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_claim_one_answer import _camp, _coach, _family


async def _solo_reported(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str]:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo", "cash"])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = made.json()["registrations"]
    return coach, parent, reg["id"]


async def _completed_rows(api: httpx.AsyncClient, headers: dict[str, str]) -> list[dict]:
    ledger = await api.get("/v1/money/ledger", headers=headers)
    assert ledger.status_code == 200, ledger.text[:300]
    return [r for m in ledger.json()["completed"] for r in m["rows"] if r["kind"] == "registration" and r["state"] == "paid"]


async def test_unreported_got_it_keeps_empty_way(api: httpx.AsyncClient) -> None:
    coach, parent, reg_id = await _solo_reported(api)
    await db.db.query("UPDATE event_registrations SET pay_method = NULL WHERE id = $1", [reg_id])
    got = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach), json={})
    assert got.is_success, got.text[:300]
    [row] = await db.db.query("SELECT method FROM outside_receipts WHERE registration_id = $1", [reg_id])
    assert row["method"] is None
    [mine] = await _completed_rows(api, keyed(parent))
    assert mine["method"] is None
    assert mine["label"] == "Paid"
    [theirs] = await _completed_rows(api, keyed(coach))
    assert theirs["method"] is None


async def test_cash_mark_paid_still_says_at_court(api: httpx.AsyncClient) -> None:
    coach, parent, reg_id = await _solo_reported(api)
    got = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach), json={"method": "cash"})
    assert got.is_success, got.text[:300]
    [mine] = await _completed_rows(api, keyed(parent))
    assert (mine["method"], mine["label"]) == ("cash", "Paid at court")
