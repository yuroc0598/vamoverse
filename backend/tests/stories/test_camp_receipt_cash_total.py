from datetime import date, timedelta

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _coach(api: httpx.AsyncClient) -> dict:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', venmo_handle = 'coachv', zelle_contact = 'c@c.c' WHERE id = $1", [coach_actor["providerId"]]
    )
    return await on_the_phone(coach_actor)


async def _camp(api: httpx.AsyncClient, coach: dict, methods: list[str]) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(10), "endDate": _in(11), "startTime": "09:00", "endTime": "12:00", "weekdays": [_weekday(10), _weekday(11)]},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": methods,
            "pricing": {"mode": "full", "priceCents": 15000},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    return event_id, created.json()["options"][0]["id"]


async def _ledger_pending(api: httpx.AsyncClient, mine: dict) -> list[dict]:
    page = await api.get("/v1/money/ledger", headers=mine)
    assert page.status_code == 200, page.text[:200]
    return page.json()["pending"]


async def test_two_children_cash_sentence_is_the_whole(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, ["cash"])
    parent = await world.player("Pat Cash")
    mia = await world.junior(parent, "Mia Cash", 2015)
    leo = await world.junior(parent, "Leo Cash", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[mia["id"], leo["id"]]])
    mine = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(mine),
        json={
            "entries": [{"playerId": mia["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert made.status_code == 201, made.text[:300]
    regs = [r["id"] for r in made.json()["registrations"]]
    detail = (await api.get(f"/v1/registrations/{regs[0]}", headers=mine)).json()
    assert detail["headline"]["body"].startswith("Bring $300 cash on ")
    assert detail["howToPay"]["amountCents"] == 30000
    rows = await _ledger_pending(api, mine)
    assert [r["amountCents"] for r in rows if r["side"] == "pay"] == [-30000]


async def test_one_child_cash_sentence(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, ["cash"])
    parent = await world.player("Pat Solo")
    mia = await world.junior(parent, "Mia Solo", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [mia["id"]])
    mine = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(mine),
        json={"entries": [{"playerId": mia["id"], "optionId": option_id}], "photoConsent": True, "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = [r["id"] for r in made.json()["registrations"]]
    detail = (await api.get(f"/v1/registrations/{reg}", headers=mine)).json()
    assert detail["headline"]["body"].startswith("Bring $150 cash on ")
    assert detail["howToPay"]["amountCents"] == 15000


async def test_one_cancelled_one_cash_left(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, ["cash"])
    parent = await world.player("Pat Left")
    mia = await world.junior(parent, "Mia Left", 2015)
    leo = await world.junior(parent, "Leo Left", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[mia["id"], leo["id"]]])
    mine = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(mine),
        json={
            "entries": [{"playerId": mia["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert made.status_code == 201, made.text[:300]
    regs = [r["id"] for r in made.json()["registrations"]]
    gone = await api.post("/v1/registrations/cancel", headers=keyed(mine), json={"eventId": event_id, "playerIds": [mia["id"]], "reasonKey": "sick"})
    assert gone.status_code == 200, gone.text[:300]
    detail = (await api.get(f"/v1/registrations/{regs[1]}", headers=mine)).json()
    assert detail["headline"]["body"].startswith("Bring $150 cash on ")
    assert detail["howToPay"]["amountCents"] == 15000
    rows = await _ledger_pending(api, mine)
    assert [r["amountCents"] for r in rows if r["side"] == "pay"] == [-15000]


async def test_one_marked_paid_one_cash_left(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, ["cash"])
    parent = await world.player("Pat Paid")
    mia = await world.junior(parent, "Mia Paid", 2015)
    leo = await world.junior(parent, "Leo Paid", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[mia["id"], leo["id"]]])
    mine = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(mine),
        json={
            "entries": [{"playerId": mia["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert made.status_code == 201, made.text[:300]
    regs = [r["id"] for r in made.json()["registrations"]]
    got = await api.post(f"/v1/host/registrations/{regs[0]}/mark-paid", headers=keyed(coach), json={"method": "cash"})
    assert got.status_code == 200, got.text[:300]
    detail = (await api.get(f"/v1/registrations/{regs[1]}", headers=mine)).json()
    assert detail["headline"]["body"].startswith("Bring $150 cash on ")
    assert detail["howToPay"]["amountCents"] == 15000


@pytest.mark.parametrize("method", ["venmo", "zelle"])
async def test_direct_sentence_has_no_amount(api: httpx.AsyncClient, method: str) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, ["venmo", "zelle"])
    parent = await world.player(f"Pat {method}")
    mia = await world.junior(parent, "Mia Vpz", 2015)
    leo = await world.junior(parent, "Leo Vpz", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[mia["id"], leo["id"]]])
    mine = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(mine),
        json={
            "entries": [{"playerId": mia["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": method,
        },
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = [r["id"] for r in made.json()["registrations"]][:1]
    detail = (await api.get(f"/v1/registrations/{reg}", headers=mine)).json()
    assert "$" not in (detail["headline"]["body"] or "")
