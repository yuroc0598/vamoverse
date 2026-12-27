from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    return await on_the_phone(coach_actor)


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    return await on_the_phone(parent), noah["id"], leo["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(5), "endDate": _in(8), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _signup(api: httpx.AsyncClient, parent_headers: dict[str, str], event_id: str, option_id: str, kid_ids: list[str]) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"entries": [{"playerId": kid_id, "optionId": option_id} for kid_id in kid_ids], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["order"]["id"]


async def _fail(order_id: str, n: int) -> None:
    regs = await db.db.query("SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY id", [order_id])
    for reg in regs:
        await db.db.query("UPDATE event_registrations SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [reg["id"]])
    for reg in regs[:n]:
        await db.db.query("UPDATE event_registrations SET payment_status = 'failed' WHERE id = $1", [reg["id"]])


async def test_failed_and_open_split_with_try_again_only_on_failed(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    parent_headers, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach_headers)
    order_id = await _signup(api, parent_headers, event_id, option_id, [noah_id, leo_id])
    await _fail(order_id, 1)
    ledger = (await api.get("/v1/money/ledger", headers=parent_headers)).json()
    assert len(ledger["pending"]) == 2
    [failed_row] = [r for r in ledger["pending"] if r["cardFailed"] is True]
    [open_row] = [r for r in ledger["pending"] if r["cardFailed"] is False]
    assert [a["key"] for a in failed_row["actions"]] == ["tryAgain"]
    assert [a["key"] for a in open_row["actions"]] == ["pay"]


async def test_all_failed_offer_try_again_on_the_whole_order(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    parent_headers, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach_headers)
    order_id = await _signup(api, parent_headers, event_id, option_id, [noah_id, leo_id])
    await _fail(order_id, 2)
    ledger = (await api.get("/v1/money/ledger", headers=parent_headers)).json()
    assert len(ledger["pending"]) == 1
    [row] = ledger["pending"]
    assert (row["cardFailed"], row["label"]) == (True, "Card didn’t go through (includes $9.27 card fee)")
    [retry] = [a for a in row["actions"] if a["key"] == "tryAgain"]
    assert (retry["command"], retry["input"]) == ("orders.payByCard", {"orderId": order_id})
