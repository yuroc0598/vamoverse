import re
from datetime import date, timedelta

import httpx

from app.core import db
from app.shared.fees import processing_fee_cents
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach


async def _family_camp(api: httpx.AsyncClient, database: db.Db, method: str) -> dict:
    coach_headers = await card_coach(api, "Alex Rivera")
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["id"]])
    start = date.fromisoformat(world.today()) + timedelta(days=10)
    days = [(start + timedelta(days=i)).isoformat() for i in range(3)]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "juniors",
            "capacity": 10,
            "ageMin": 8,
            "ageMax": 14,
            "schedule": {"startDate": days[0], "endDate": days[2], "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card", "venmo"],
            "options": [{"label": "All three days", "priceCents": 24000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]

    dave_headers = await onboard_player(api, await signup(api, fresh_phone(), "Dave Kim"), "Dave Kim")
    year = int(world.today()[:4]) - 10
    kids = []
    for name in ("Noah Kim", "Leo Kim"):
        made = await api.post(
            "/v1/players",
            headers=keyed(dave_headers),
            json={"displayName": name, "birthYear": year, "gender": "male", "guardianConsent": True, "level": {"tier": "green_ball"}},
        )
        assert made.is_success, made.text[:200]
        kids.append(made.json()["id"])
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave_headers),
        json={
            "entries": [{"playerId": kids[0], "optionId": option_id}, {"playerId": kids[1], "optionId": option_id}],
            "photoConsent": True,
            "method": method,
        },
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    return {
        "coach": coach_headers,
        "dave": dave_headers,
        "event": event_id,
        "order": placed.json()["order"]["id"],
        "ids": [r["id"] for r in placed.json()["registrations"]],
        "checkout": placed.json().get("checkoutUrl"),
        "window": {"from": world.in_days(9), "to": world.in_days(13)},
    }


async def _surfaces(api: httpx.AsyncClient, f: dict) -> dict:
    calendar = (await api.get("/v1/calendar", headers=f["dave"], params={**f["window"], "timezone": "America/Los_Angeles"})).json()
    days = [i for i in calendar["items"] if (i.get("link") or {}).get("registrationId") in f["ids"]]
    todo = (await api.get("/v1/todo", headers=f["dave"])).json()
    details = [(await api.get(f"/v1/registrations/{i}", headers=f["dave"])).json() for i in f["ids"]]
    coach_todo = (await api.get("/v1/todo", headers=f["coach"])).json()
    return {"days": days, "todo": todo, "details": details, "coach_todo": coach_todo}


async def test_family_card_payment_reads_paid_everywhere(api: httpx.AsyncClient, database: db.Db) -> None:
    f = await _family_camp(api, database, "card")
    total = 48000 + processing_fee_cents(48000)
    payment = re.search(r"id=(pay_[0-9a-f]+)", f["checkout"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    after = await _surfaces(api, f)
    pay_cards = [c for c in after["todo"]["cards"] if c["kind"] == "pay" and any(i in c["id"] for i in f["ids"])]
    assert pay_cards == []
    assert len(after["days"]) == 6
    assert len({d["link"]["dayId"] for d in after["days"]}) == 3
    assert {tuple(sorted(d.get("pay", {}).items())) for d in after["days"]} == {tuple(sorted({"key": "paid", "label": "Paid"}.items()))}
    for detail in after["details"]:
        assert (detail["registration"]["status"], detail["registration"]["paymentStatus"], detail["registration"]["payMethod"]) == ("confirmed", "paid", "card")
        assert detail["payByCard"] is None and detail["howToPay"] is None and detail["hold"] is None
        assert detail["order"]["totalCents"] == total
        assert detail["orderStatus"] is None


async def test_family_claim_reads_sent_everywhere(api: httpx.AsyncClient, database: db.Db) -> None:
    f = await _family_camp(api, database, "venmo")
    marked = await api.post(f"/v1/orders/{f['order']}/mark-sent", headers=keyed(f["dave"]), json={"method": "venmo"})
    assert marked.is_success, marked.text[:200]
    claimed = await _surfaces(api, f)
    assert len(claimed["days"]) == 6
    for detail in claimed["details"]:
        assert (detail["registration"]["status"], detail["registration"]["paymentStatus"], detail["registration"]["payMethod"]) == ("confirmed", "due", "venmo")
        assert detail["order"]["totalCents"] == 48000
        assert detail["howToPay"]["sent"] is not None and detail["howToPay"]["sent"]["method"] == "venmo"
    labels = [d["pay"]["label"] for d in claimed["days"]] + [d["orderStatus"]["label"] for d in claimed["details"]]
    assert len(labels) == 8 and len(set(labels)) == 1
    claims = [c for c in claimed["coach_todo"]["cards"] if c["kind"] == "claim"]
    assert len(claims) == 1 and claims[0]["id"] == f"claim:{f['order']}"

    settled = await api.post(f"/v1/orders/{f['order']}/mark-paid", headers=keyed(f["coach"]), json={"method": "venmo"})
    assert settled.is_success, settled.text[:200]
    done = await _surfaces(api, f)
    assert [d["registration"]["paymentStatus"] for d in done["details"]] == ["paid_external", "paid_external"]
    assert [c for c in done["coach_todo"]["cards"] if c["kind"] == "claim"] == []


async def test_paid_order_refuses_every_other_way_to_pay(api: httpx.AsyncClient, database: db.Db) -> None:
    f = await _family_camp(api, database, "card")
    payment = re.search(r"id=(pay_[0-9a-f]+)", f["checkout"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})

    async def refused(method: str, url: str, body: dict, reason: str) -> None:
        answer = await api.request(method, url, headers=keyed(f["dave"]), json=body)
        assert answer.json()["error"]["details"]["reason"] == reason, answer.text[:200]

    await refused("POST", f"/v1/orders/{f['order']}/pay-by-card", {}, "nothing_owed")
    await refused("POST", f"/v1/registrations/{f['ids'][0]}/pay-balance", {}, "nothing_owed")
    await refused("POST", f"/v1/registrations/{f['ids'][0]}/checkout", {}, "not_payable")
    await refused("POST", f"/v1/orders/{f['order']}/mark-sent", {"method": "venmo"}, "nothing_owed")


async def test_open_claim_refuses_every_other_way_to_pay(api: httpx.AsyncClient, database: db.Db) -> None:
    f = await _family_camp(api, database, "venmo")
    marked = await api.post(f"/v1/orders/{f['order']}/mark-sent", headers=keyed(f["dave"]), json={"method": "venmo"})
    assert marked.is_success, marked.text[:200]

    async def refused(method: str, url: str, body: dict, reason: str) -> None:
        answer = await api.request(method, url, headers=keyed(f["dave"]), json=body)
        assert answer.json()["error"]["details"]["reason"] == reason, answer.text[:200]

    await refused("POST", f"/v1/orders/{f['order']}/pay-by-card", {}, "claim_pending")
    await refused("POST", f"/v1/registrations/{f['ids'][0]}/pay-balance", {}, "claim_pending")
    await refused("POST", f"/v1/registrations/{f['ids'][0]}/checkout", {}, "not_payable")
    [claims] = await database.query("SELECT count(*)::int AS n FROM event_registrations WHERE order_id = $1 AND sent_at IS NOT NULL", [f["order"]])
    assert claims["n"] == 2
    notices = await database.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'payment.sent'")
    assert notices[0]["n"] == 1
