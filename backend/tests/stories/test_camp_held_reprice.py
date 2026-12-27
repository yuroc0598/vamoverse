import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    headers = await on_the_phone(coach_actor)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return headers


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _camp(api: httpx.AsyncClient, coach: dict[str, str], price_cents: int) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {
                "startDate": _in(9),
                "endDate": _in(11),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(9), _weekday(10), _weekday(11)],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "pricing": {"mode": "full", "priceCents": price_cents},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _held_reg(api: httpx.AsyncClient, family: dict[str, str], event_id: str, option_id: str, player_id: str) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(family),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["checkoutUrl"] is not None
    assert made.json()["repriced"] is None
    return made.json()["registration"]["id"]


async def _price_of(reg_id: str) -> tuple[int, int]:
    [row] = await db.db.query("SELECT price_cents AS price, balance_due_cents AS balance FROM event_registrations WHERE id = $1", [reg_id])
    return row["price"], row["balance"]


async def test_price_edit_reprices_held_unpaid(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    family, noah, _leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 3000)
    reg_id = await _held_reg(api, family, event_id, option_id, noah)
    edited = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"pricing": {"mode": "full", "priceCents": 3500}})
    assert edited.is_success, edited.text[:300]
    assert await _price_of(reg_id) == (3500, None)


async def test_confirmed_keeps_its_price(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    family, noah, _leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 3000)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(family),
        json={"optionId": option_id, "playerId": noah, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    edited = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"pricing": {"mode": "full", "priceCents": 3500}})
    assert edited.is_success, edited.text[:300]
    assert await _price_of(made.json()["registration"]["id"]) == (3000, None)


async def test_open_backstop_notices_and_pays_once(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    family, noah, _leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 3000)
    reg_id = await _held_reg(api, family, event_id, option_id, noah)
    await db.db.query("UPDATE event_options SET price_cents = 3500 WHERE id = $1", [option_id])
    first = await api.post(f"/v1/registrations/{reg_id}/checkout", headers=keyed(family))
    assert first.is_success, first.text[:300]
    assert first.json()["checkoutUrl"] is None
    assert first.json()["repriced"] == {
        "wasCents": 3000,
        "nowCents": 3500,
        "line": "It now costs $35, not $30. Nothing was booked or charged.",
    }
    assert await _price_of(reg_id) == (3500, None)
    rows = await db.db.query("SELECT status FROM payments WHERE registration_id = $1 AND mode = 'checkout'", [reg_id])
    assert rows and all(row["status"] != "pending" for row in rows)
    second = await api.post(f"/v1/registrations/{reg_id}/checkout", headers=keyed(family))
    assert second.is_success, second.text[:300]
    assert second.json()["checkoutUrl"] is not None
    assert second.json()["repriced"] is None
    payment = re.search(r"id=(pay_[0-9a-f]+)", second.json()["checkoutUrl"]).group(1)
    [row] = await db.db.query("SELECT amount_cents AS amount FROM payments WHERE id = $1", [payment])
    assert row["amount"] == 3500


async def _terms_of(reg_id: str) -> tuple[int | None, int | None]:
    [row] = await db.db.query("SELECT refund_full_days_before AS full, refund_late_pct AS pct FROM event_registrations WHERE id = $1", [reg_id])
    return row["full"], row["pct"]


async def test_terms_edit_syncs_held_unpaid(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    family, noah, _leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 3000)
    reg_id = await _held_reg(api, family, event_id, option_id, noah)
    assert await _terms_of(reg_id) == (7, 50)
    edited = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"refund": {"fullRefundDaysBefore": 2, "lateRefundPct": 50}})
    assert edited.is_success, edited.text[:300]
    assert await _terms_of(reg_id) == (2, 50)


async def test_terms_backstop_notices_on_repay(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    family, noah, _leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 3000)
    reg_id = await _held_reg(api, family, event_id, option_id, noah)
    await db.db.query("UPDATE events SET refund_full_days_before = 2 WHERE id = $1", [event_id])
    first = await api.post(f"/v1/registrations/{reg_id}/checkout", headers=keyed(family))
    assert first.is_success, first.text[:300]
    assert first.json()["checkoutUrl"] is not None
    assert first.json()["repriced"] is None
    assert await _terms_of(reg_id) == (2, 50)


async def test_confirmed_keeps_terms_on_edit(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    family, noah, _leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 3000)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(family),
        json={"optionId": option_id, "playerId": noah, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    edited = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"refund": {"fullRefundDaysBefore": 2, "lateRefundPct": 0}})
    assert edited.is_success, edited.text[:300]
    assert await _terms_of(made.json()["registration"]["id"]) == (7, 50)
