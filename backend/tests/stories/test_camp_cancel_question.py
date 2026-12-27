import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [provider])
    return coach_headers


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str]:
    start = (date.today() + timedelta(days=5)).isoformat()
    end = (date.today() + timedelta(days=6)).isoformat()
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
            "options": [{"label": "Whole camp", "priceCents": 20000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _camper(api: httpx.AsyncClient, name: str, kid: str, option_id: str, event_id: str, method: str) -> tuple[dict[str, str], str]:
    parent = await world.player(name)
    junior = await world.junior(parent, kid, 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    headers = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": junior["id"], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    return headers, made.json()["registration"]["id"]


async def _pay(api: httpx.AsyncClient, made_reg_id: str, event_id: str) -> None:
    [row] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1 ORDER BY created_at DESC LIMIT 1", [made_reg_id])
    _ = event_id
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": row["id"]})


async def test_camp_day_cancel_asks_the_lesson_question(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 2
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2014)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    dave = await on_the_phone(parent)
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
    for reg in made.json()["registrations"]:
        await _pay(api, reg["id"], event_id)
    sarah, sarah_reg = await _camper(api, "Sarah Lin", "Mia Lin", option_id, event_id, "venmo")
    sent = await api.post(f"/v1/registrations/{sarah_reg}/mark-sent", headers=keyed(sarah), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    ana, _ = await _camper(api, "Ana Ruiz", "Eva Ruiz", option_id, event_id, "card")
    _ = ana
    seen = await api.get(f"/v1/host/events/{event_id}/days/{days[0]['id']}/cancel-preview", headers=coach_headers)
    assert seen.status_code == 200, seen.text[:300]
    preview = seen.json()
    question = preview["question"]
    assert (question["empty"], question["reasonNeeded"]) == (False, True)
    assert (question["told"]["count"], question["told"]["unit"]) == (3, "family")
    assert [s["id"] for s in question["sessions"]] == [days[0]["id"]]
    assert (question["cardCents"], question["coachCents"]) == (20612, 0)
    assert question["reportedPayments"] == [{"name": "Sarah", "amountCents": 10000}]
    by_name = {f["name"]: f["lines"] for f in question["families"]}
    assert [(line["way"], line["amountCents"]) for line in by_name["Dave · Noah and Leo"]] == [("card", 20612)]
    assert [(line["way"], line["amountCents"], line["ifArrived"]) for line in by_name["Sarah · Mia"]] == [("direct", 10000, True)]
    assert [(line["way"], line["amountCents"]) for line in by_name["Ana · Eva"]] == [("open", 10000)]
    assert question["version"]
    keys = keyed(coach_headers)
    unsaid = await api.post(f"/v1/host/events/{event_id}/days/{days[0]['id']}/cancel", headers=keys, json={"version": question["version"]})
    assert (unsaid.status_code, unsaid.json()["error"]["details"]["reason"]) == (422, "reason_required"), unsaid.text[:300]
    stale = await api.post(f"/v1/host/events/{event_id}/days/{days[0]['id']}/cancel", headers=keys, json={"version": "old", "reasonKey": "weather"})
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "version_changed"), stale.text[:300]
    done = await api.post(
        f"/v1/host/events/{event_id}/days/{days[0]['id']}/cancel",
        headers=keyed(coach_headers),
        json={"version": question["version"], "reasonKey": "weather", "note": "Courts are wet"},
    )
    assert done.status_code == 200, done.text[:300]
    assert done.json()["refundedCents"] == 20612
    [closed] = await db.db.query("SELECT status, cancel_reason FROM event_days WHERE id = $1", [days[0]["id"]])
    assert closed["status"] == "cancelled" and closed["cancel_reason"] == "Weather. Courts are wet"
    legacy = await api.post(f"/v1/host/events/{event_id}/days/{days[1]['id']}/cancel", headers=keyed(coach_headers), json={"reason": "Rain"})
    assert legacy.status_code == 200, legacy.text[:300]


async def test_whole_camp_cancel_asks_the_lesson_question(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2014)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    dave = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={"optionId": option_id, "playerId": noah["id"], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    await _pay(api, made.json()["registration"]["id"], event_id)
    sarah, sarah_reg = await _camper(api, "Sarah Lin", "Mia Lin", option_id, event_id, "venmo")
    sent = await api.post(f"/v1/registrations/{sarah_reg}/mark-sent", headers=keyed(sarah), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    seen = await api.get(f"/v1/host/events/{event_id}/cancel-preview", headers=coach_headers)
    assert seen.status_code == 200, seen.text[:300]
    question = seen.json()["question"]
    assert (question["empty"], question["reasonNeeded"]) == (False, True)
    assert len(question["sessions"]) == 2
    assert question["reportedPayments"] == [{"name": "Sarah", "amountCents": 20000}]
    by_name = {f["name"]: f["lines"] for f in question["families"]}
    assert by_name["Dave · Noah"][0]["way"] == "card" and by_name["Dave · Noah"][0]["amountCents"] >= 20000
    done = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(coach_headers), json={"version": question["version"], "reasonKey": "weather"})
    assert done.status_code == 200, done.text[:300]
    [closed] = await db.db.query("SELECT status FROM events WHERE id = $1", [event_id])
    assert closed["status"] == "cancelled"
