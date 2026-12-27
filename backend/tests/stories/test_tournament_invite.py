import re
import uuid
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider])
    return coach_headers, provider


async def _junior(api: httpx.AsyncClient, coach_headers: dict[str, str], parent_name: str, kid_name: str, year: int) -> tuple[dict[str, str], str]:
    parent = await world.player(parent_name)
    kid = await world.junior(parent, kid_name, year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    phone = await on_the_phone(parent)
    lesson = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 500,
            "methods": ["cash"],
            "startDate": (date.today() + timedelta(days=2)).isoformat(),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert lesson.is_success, lesson.text[:300]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson.json()["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers={**phone, "Idempotency-Key": uuid.uuid4().hex}, json={"sessionId": session["id"], "playerIds": [kid["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:200]
    return phone, kid["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _tournament(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, list[dict]]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "match",
            "title": "Fremont Open",
            "audience": "all",
            "capacity": 32,
            "locationName": "Fremont Courts",
            "schedule": {"startDate": _in(9), "endDate": _in(10), "startTime": "08:30", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [
                {"label": "Girls 12s", "priceCents": 10000, "capacity": 8, "division": {"format": "singles", "gender": "mixed"}},
                {"label": "Girls 14s", "priceCents": 15000, "capacity": 8, "division": {"format": "singles", "gender": "mixed"}},
            ],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))).is_success
    return event_id, created.json()["options"]


async def _invite_cards() -> list[dict]:
    return await db.db.query("SELECT audience, body FROM messages WHERE kind = 'update' AND update_kind = 'invite' ORDER BY audience, body")


async def test_tournament_invite_card_accept_decline(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _coach(api)
    event_id, options = await _tournament(api, coach)
    phone, maya_id = await _junior(api, coach, "Maya Parent", "Maya Kid", 2015)
    sent = await api.post("/v1/coach/invites", headers=keyed(coach), json={"playerIds": [maya_id], "eventId": event_id})
    assert sent.status_code == 201, sent.text[:300]
    assert sent.json()["sent"] == 1
    [reg] = await db.db.query('SELECT id, option_id AS "optionId", status FROM event_registrations WHERE player_id = $1', [maya_id])
    assert (reg["status"], reg["optionId"]) == ("invited", options[0]["id"])
    cards = await _invite_cards()
    assert [c["audience"] for c in cards] == ["coach", "others"], cards
    [thread] = [t for t in (await api.get("/v1/threads", headers=phone)).json()["items"] if t["kind"] == "direct"]
    day = await api.get(f"/v1/threads/{thread['id']}/events", headers=phone)
    assert "tournament invite" in day.json()["labels"], day.text[:400]
    todo = await api.get("/v1/todo", headers=phone)
    assert any(c.get("kind") == "event_invite" for c in todo.json()["cards"]), todo.text[:500]
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"optionId": options[0]["id"], "playerId": maya_id, "photoConsent": True, "method": "card"},
    )
    assert placed.status_code == 201, placed.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", placed.json()["checkoutUrl"]).group(1)
    paid = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert paid.is_success, paid.text[:300]
    [row] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [placed.json()["registration"]["id"]])
    assert row["status"] == "confirmed"
    phone2, leo_id = await _junior(api, coach, "Leo Parent", "Leo Kid", 2015)
    sent2 = await api.post("/v1/coach/invites", headers=keyed(coach), json={"playerIds": [leo_id], "eventId": event_id})
    assert sent2.json()["sent"] == 1
    [leo] = await db.db.query("SELECT id FROM event_registrations WHERE player_id = $1", [leo_id])
    declined = await api.post(f"/v1/registrations/{leo['id']}/decline", headers=keyed(phone2))
    assert declined.is_success, declined.text[:300]
    off = await db.db.query("SELECT audience, body FROM messages WHERE kind = 'update' AND update_kind = 'invite_declined' ORDER BY audience")
    assert [m["audience"] for m in off] == ["coach", "others"], off


async def test_tournament_invite_no_fitting_group_skipped(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "match",
            "title": "Tiny Open",
            "audience": "all",
            "capacity": 1,
            "locationName": "Fremont Courts",
            "schedule": {"startDate": _in(9), "endDate": _in(10), "startTime": "08:30", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "Solo", "priceCents": 10000, "capacity": 1, "division": {"format": "singles", "gender": "mixed"}}],
        },
    )
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    phone1, kid1 = await _junior(api, coach, "P1", "Kid One", 2015)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone1),
        json={"optionId": created.json()["options"][0]["id"], "playerId": kid1, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})).is_success
    _, kid2 = await _junior(api, coach, "P2", "Kid Two", 2015)
    sent = await api.post("/v1/coach/invites", headers=keyed(coach), json={"playerIds": [kid2], "eventId": event_id})
    assert sent.status_code == 201, sent.text[:300]
    assert (sent.json()["sent"], sent.json()["skipped"]) == (0, [{"name": "Kid Two", "reason": "No fitting group"}])


async def test_tournament_invite_refused_when_draw_made(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.events.service import draws as draws_svc

    coach, _ = await _coach(api)
    event_id, options = await _tournament(api, coach)
    phone1, kid1 = await _junior(api, coach, "P1", "Kid One", 2015)
    phone2, kid2 = await _junior(api, coach, "P2", "Kid Two", 2015)
    for phone, kid in ((phone1, kid1), (phone2, kid2)):
        made = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(phone),
            json={"optionId": options[0]["id"], "playerId": kid, "photoConsent": True, "method": "card"},
        )
        assert made.status_code == 201, made.text[:300]
        payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
        assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})).is_success
    division = await draws_svc.require_division(database, options[0]["id"])
    await draws_svc.generate_draw(database, division, "single_elimination", "rating")
    phone, maya_id = await _junior(api, coach, "Maya Parent", "Maya Kid", 2015)
    direct = await api.post(f"/v1/host/events/{event_id}/options/{options[0]['id']}/invites", headers=keyed(coach), json={"playerId": maya_id})
    assert direct.status_code == 403, direct.text[:300]
    assert direct.json()["error"]["details"]["reason"] == "draw_made"
