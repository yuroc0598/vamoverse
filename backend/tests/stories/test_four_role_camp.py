from __future__ import annotations

from datetime import date, timedelta
from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people
from tests.stories.conftest import business_at


async def _camp(
    api: httpx.AsyncClient, team: dict, start: str, days: int, methods: list[str], price: int, audience: str = "adults"
) -> tuple[str, str, list[str]]:
    end = (date.fromisoformat(start) + timedelta(days=days - 1)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=team,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Break Camp",
            "audience": audience,
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": methods,
            "options": [{"label": "Whole camp", "priceCents": price}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=team, json={})).status_code in (200, 201)
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=team)).json()
    return event_id, detail["options"][0]["id"], [d["id"] for d in detail["days"]]


async def _register(api: httpx.AsyncClient, event_id: str, option_id: str, person: dict, player_id: str, method: str) -> str:
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": method},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    return placed.json()["registration"]["id"]


async def test_camp_day_cancel_refunds_share_per_payment_state(api: httpx.AsyncClient) -> None:
    business_at("2026-12-01T00:25:00.000Z")
    teacher, team = await _people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    event_id, option_id, days = await _camp(api, team, "2026-12-21", 4, ["cash", "venmo"], 40000)
    assert len(days) == 4
    maya = await world.player("Maya Chen")
    [maya_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    free = await _register(api, event_id, option_id, maya, maya_player["id"], "cash")
    preview = await api.get(f"/v1/registrations/{free}/days/{days[0]}/cancel-preview", headers=await on_the_phone(maya))
    assert preview.status_code == 200, preview.text[:300]
    assert (preview.json()["shareCents"], preview.json()["feeKeptCents"], preview.json()["refundedCents"], preview.json()["remainingDays"]) == (10000, 0, 0, 3)
    assert len(preview.json()["rule"]) > 0
    done = await api.post(f"/v1/registrations/{free}/days/{days[0]}/cancel", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    assert done.status_code == 200, done.text[:300]
    assert (done.json()["remainingDays"], done.json()["priceAfterCents"]) == (3, 30000)
    [note] = await _db.db.query(
        "SELECT body FROM notifications WHERE user_id = $1 AND kind = 'event.day_cancelled' ORDER BY created_at DESC LIMIT 1", [maya["userId"]]
    )
    assert "$100" in note["body"]
    dave = await world.player("Dave Kim")
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [dave["userId"]])
    paid = await _register(api, event_id, option_id, dave, dave_player["id"], "venmo")
    assert (
        await api.post(f"/v1/registrations/{paid}/mark-sent", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert (await api.post(f"/v1/host/registrations/{paid}/mark-paid", headers={**team, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    paid_preview = await api.get(f"/v1/registrations/{paid}/days/{days[1]}/cancel-preview", headers=await on_the_phone(dave))
    assert (paid_preview.json()["shareCents"], paid_preview.json()["refundedCents"]) == (10000, 0)
    assert "Alex sends $100 back by Venmo." in paid_preview.json()["refundLine"]
    assert (
        await api.post(f"/v1/registrations/{paid}/days/{days[1]}/cancel", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 200
    [due] = await _db.db.query("SELECT amount_cents AS c FROM refunds_due WHERE registration_id = $1 ORDER BY created_at DESC LIMIT 1", [paid])
    assert due["c"] == 10000
    [coach_note] = await _db.db.query(
        "SELECT body FROM notifications WHERE user_id = $1 AND kind = 'event.signup_cancelled' ORDER BY created_at DESC LIMIT 1", [teacher["userId"]]
    )
    assert "Alex sends $100 back by Venmo." in coach_note["body"]
    assert "pay $100 less" not in coach_note["body"]
    [family_note] = await _db.db.query(
        "SELECT body FROM notifications WHERE user_id = $1 AND kind = 'event.day_cancelled' ORDER BY created_at DESC LIMIT 1", [dave["userId"]]
    )
    assert "Alex sends $100 back by Venmo." in family_note["body"]
    for day in (days[2], days[3], days[0]):
        assert (
            await api.post(f"/v1/registrations/{paid}/days/{day}/cancel", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={})
        ).status_code == 200
    [reg] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [paid])
    assert reg["status"] == "cancelled"


async def test_camp_invite_posts_line_and_todo_card(api: httpx.AsyncClient) -> None:
    business_at("2026-12-01T00:25:00.000Z")
    teacher, team = await _people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    event_id, option_id, _days = await _camp(api, team, "2026-12-28", 3, ["venmo"], 27000, "juniors")
    dave = await world.player("Dave Kim")
    [leo] = await _people.kids(dave, ("Leo Kim",))
    asked = await api.post("/v1/connection-requests", headers=team, json={"userId": dave["userId"]})
    assert asked.status_code in (200, 201), asked.text[:200]
    assert (await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=await on_the_phone(dave), json={})).status_code in (200, 201)
    invited = await api.post(
        f"/v1/host/events/{event_id}/options/{option_id}/invites", headers={**team, "Idempotency-Key": uuid4().hex}, json={"playerId": leo["id"]}
    )
    assert invited.status_code in (200, 201), invited.text[:300]
    reg_id = invited.json()["registrationId"]
    [reg] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert reg["status"] == "invited"
    lines = await _db.db.query(
        "SELECT body FROM messages WHERE update_kind = 'invite' AND subject_type = 'registration' AND subject_id = $1 ORDER BY body", [reg_id]
    )
    assert [row["body"] for row in lines] == ["Alex invited you to Winter Break Camp for Leo.", "You invited Dave to Winter Break Camp for Leo."]
    cards = await api.get("/v1/todo", headers=await on_the_phone(dave))
    assert cards.status_code == 200, cards.text[:200]
    invite_cards = [c for c in cards.json()["cards"] if c["kind"] == "event_invite"]
    assert len(invite_cards) == 1
    assert invite_cards[0]["id"] == f"event_invite:{reg_id}"
    assert invite_cards[0]["path"] == f"/e/{event_id}?option={option_id}"
    assert invite_cards[0]["badge"] is True
