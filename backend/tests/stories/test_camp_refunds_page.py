import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coachvenmo' WHERE id = $1", [provider])
    return coach_headers, provider


async def _family_three(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str, str]:
    parent = await world.player("Dave Kim")
    kids = [await world.junior(parent, name, year) for name, year in [("Noah Kim", 2015), ("Leo Kim", 2016), ("Mia Kim", 2017)]]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[k["id"] for k in kids]])
    return await on_the_phone(parent), kids[0]["id"], kids[1]["id"], kids[2]["id"]


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], price_cents: int = 15000) -> tuple[str, str]:
    start = (date.today() + timedelta(days=9)).isoformat()
    end = (date.today() + timedelta(days=12)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card", "venmo"],
            "options": [{"label": "Whole camp", "priceCents": price_cents}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))).is_success
    return event_id, created.json()["options"][0]["id"]


async def _pay_order(api: httpx.AsyncClient, made: httpx.Response) -> None:
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})


async def _mixed_camp(api: httpx.AsyncClient) -> tuple[dict, dict, str, str, str]:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach)
    parent, noah_id, leo_id, mia_id = await _family_three(api)
    card_made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, card_made)
    venmo_made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": leo_id, "photoConsent": True, "method": "venmo"},
    )
    leo_reg = venmo_made.json()["registration"]["id"]
    got_it = await api.post(f"/v1/host/registrations/{leo_reg}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert got_it.is_success, got_it.text[:300]
    due_made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": mia_id, "photoConsent": True, "method": "venmo"},
    )
    assert due_made.status_code == 201, due_made.text[:300]
    return coach, parent, event_id, card_made.json()["registration"]["id"], leo_reg


async def test_149_refunds_page_mixed_rows(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _parent, event_id, _noah_reg, _leo_reg = await _mixed_camp(api)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert cancelled.is_success, cancelled.text[:300]
    page = await api.get(f"/v1/host/events/{event_id}/refunds", headers=coach)
    assert page.is_success, page.text[:300]
    body = page.json()
    assert body["wholeCancelled"] is False
    assert body["headline"].endswith("was cancelled for rain. Each camper gets one day back: $37.50.")
    assert body["refundsLine"].endswith("cancelled · $37.50 a day per camper")
    by_name = {r["playerName"]: r for r in body["rows"]}
    noah, leo, mia = by_name["Noah Kim"], by_name["Leo Kim"], by_name["Mia Kim"]
    assert noah["state"] == "refunded" and noah["way"] == "card"
    assert noah["amountCents"] == noah["feeCents"] + 3750 and "went back to their card" in noah["line"]
    assert noah["markSent"] is None
    assert leo["state"] == "to_send" and leo["way"] == "venmo" and leo["amountCents"] == 3750
    assert leo["markSent"]["title"] == "Mark $37.50 as sent?"
    assert leo["markSent"]["button"] == "Mark sent"
    assert leo["markSent"]["input"]["registrationId"] == leo["registrationId"]
    assert mia["state"] == "nothing" and "Nothing to refund." in mia["line"]
    assert body["sums"] == {"autoBackCents": noah["amountCents"], "toSendCents": 3750}

    sent = await api.post(f"/v1/host/registrations/{leo['registrationId']}/refund-sent", headers=keyed(coach), json={})
    assert sent.is_success, sent.text[:300]
    again = await api.get(f"/v1/host/events/{event_id}/refunds", headers=coach)
    leo2 = next(r for r in again.json()["rows"] if r["playerName"] == "Leo Kim")
    assert leo2["state"] == "sent" and leo2["sentAt"] is not None and leo2["markSent"] is None
    assert again.json()["sums"]["toSendCents"] == 0
    twice = await api.post(f"/v1/host/registrations/{leo['registrationId']}/refund-sent", headers=keyed(coach), json={})
    assert twice.is_success, twice.text[:300]


async def test_207_whole_cancel_refunds_page(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _parent, event_id, _noah_reg, _leo_reg = await _mixed_camp(api)
    cancelled = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert cancelled.is_success, cancelled.text[:300]
    page = await api.get(f"/v1/host/events/{event_id}/refunds", headers=coach)
    assert page.is_success, page.text[:300]
    body = page.json()
    assert body["wholeCancelled"] is True
    assert body["headline"] == "Winter Junior Camp was cancelled for rain."
    assert len(body["days"]) == 1 and body["days"][0]["dayId"] is None
    assert {r["state"] for r in body["rows"]} >= {"refunded", "to_send", "nothing"}


async def test_149_dated_option_day_back(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    start = (date.today() + timedelta(days=9)).isoformat()
    end = (date.today() + timedelta(days=12)).isoformat()
    mid = (date.today() + timedelta(days=10)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "Weekend Clinic",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "First two days", "priceCents": 10000, "dates": [start, mid]}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert cancelled.is_success, cancelled.text[:300]
    page = await api.get(f"/v1/host/events/{event_id}/refunds", headers=coach)
    assert page.is_success, page.text[:300]
    assert page.json()["headline"].endswith("Each camper gets one day back: $50.")


async def test_149_mixed_card_and_outside_sums(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _parent, event_id, noah_reg, _leo_reg = await _mixed_camp(api)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert cancelled.is_success, cancelled.text[:300]
    [event] = await db.db.query("SELECT creator_provider_id AS provider FROM events WHERE id = $1", [event_id])
    await db.db.query(
        "INSERT INTO refunds_due (id, provider_id, registration_id, amount_cents, method, reason) VALUES ($1, $2, $3, 2000, 'venmo', 'remainder') RETURNING id",
        ["due_mixed_open", event["provider"], noah_reg],
    )
    await db.db.query(
        "INSERT INTO refunds_due (id, provider_id, registration_id, amount_cents, method, reason, sent_at) VALUES ($1, $2, $3, 1000, 'venmo', 'part', now())"
        " RETURNING id",
        ["due_mixed_sent", event["provider"], noah_reg],
    )
    [pay] = await db.db.query(
        "SELECT COALESCE(sum(refunded_cents), 0)::int AS back, COALESCE(sum(fee_refunded_cents), 0)::int AS fee FROM payments WHERE registration_id = $1",
        [noah_reg],
    )
    page = await api.get(f"/v1/host/events/{event_id}/refunds", headers=coach)
    assert page.is_success, page.text[:300]
    body = page.json()
    noah = next(r for r in body["rows"] if r["playerName"] == "Noah Kim")
    assert noah["state"] == "to_send"
    assert "Send $20 by Venmo." in noah["line"] and "Already sent $10." in noah["line"] and "went back to their card" in noah["line"]
    assert body["sums"]["toSendCents"] == 2000 + 3750
    assert body["sums"]["autoBackCents"] == pay["back"] + pay["fee"]
