from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_order_payment import _camp, _card_coach, _dave_family, _pay


async def _camp_far(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str]:
    start = (date.today() + timedelta(days=10)).isoformat()
    end = (date.today() + timedelta(days=11)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card", "venmo"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _venmo_order(api: httpx.AsyncClient) -> tuple[str, str, str, dict[str, str], dict[str, str]]:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    _parent, noah, leo, dave = await _dave_family(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert made.status_code == 201, made.text[:300]
    regs = made.json()["registrations"]
    [order] = await db.db.query("SELECT order_id FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    return event_id, order["order_id"], regs[0]["id"], dave, coach_headers


async def _days(api: httpx.AsyncClient, event_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(rows) == 2
    return [r["id"] for r in rows]


async def _players(api: httpx.AsyncClient, dave: dict[str, str], order_id: str) -> tuple[list[str], str]:
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    return body["players"], body["playersText"]


async def test_open_bill_names_only_children_who_owe(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp_far(api, coach_headers)
    _parent, noah, leo, dave = await _dave_family(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert made.status_code == 201, made.text[:300]
    regs = made.json()["registrations"]
    [order] = await db.db.query("SELECT order_id FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    order_id = order["order_id"]
    first, second = await _days(api, event_id)
    drop = await api.post(f"/v1/host/events/{event_id}/days/{second}/cancel", headers=keyed(coach_headers), json={"reason": "Rain"})
    assert drop.is_success, drop.text[:300]
    cancel_day = await api.post(f"/v1/registrations/{regs[0]['id']}/days/{first}/cancel", headers=keyed(dave))
    assert cancel_day.is_success, cancel_day.text[:300]
    players, text = await _players(api, dave, order_id)
    assert (players, text) == (["Leo Kim"], "Leo")


async def test_open_bill_without_cancels_names_both(api: httpx.AsyncClient) -> None:
    _event, order_id, _reg, dave, _coach = await _venmo_order(api)
    players, text = await _players(api, dave, order_id)
    assert (players, text) == (["Noah Kim", "Leo Kim"], "Noah and Leo")


async def test_open_bill_with_shared_cancel_names_both(api: httpx.AsyncClient) -> None:
    event_id, order_id, _reg, dave, coach_headers = await _venmo_order(api)
    _first, second = await _days(api, event_id)
    drop = await api.post(f"/v1/host/events/{event_id}/days/{second}/cancel", headers=keyed(coach_headers), json={"reason": "Rain"})
    assert drop.is_success, drop.text[:300]
    players, text = await _players(api, dave, order_id)
    assert (players, text) == (["Noah Kim", "Leo Kim"], "Noah and Leo")


async def test_paid_bill_keeps_both_after_child_cancel(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    _parent, noah, leo, dave = await _dave_family(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert made.status_code == 201, made.text[:300]
    regs = made.json()["registrations"]
    for reg in regs:
        await _pay(api, reg["id"])
    cancel = await api.post(f"/v1/registrations/{regs[0]['id']}/cancel", headers=keyed(dave), json={})
    assert cancel.is_success, cancel.text[:300]
    [order] = await db.db.query("SELECT order_id FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    players, text = await _players(api, dave, order["order_id"])
    assert (players, text) == (["Noah Kim", "Leo Kim"], "Noah and Leo")
