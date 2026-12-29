from datetime import UTC, datetime
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events
from app.domains.events.service import lists as lists_svc
from app.domains.events.service import views as views_svc
from app.domains.events.types import EventSearch
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_event_days_range(api: httpx.AsyncClient) -> None:
    _teacher, headers, _maya, _event, _option, _reg = await money.camp_world(api, methods=["venmo"])
    base = keyed(headers)
    ok = await api.get("/v1/event-days", headers=base, params={"days": 14})
    assert ok.status_code == 200, ok.text[:200]
    bad = await api.get("/v1/event-days", headers=base, params={"from": "2027-02-10", "to": "2027-01-01"})
    assert bad.status_code == 422
    assert "Range" in bad.json()["error"]["message"]


async def test_roster_summary_with_option(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    made = await _world.camp(teacher, title="Capped", methods=["venmo"], capacity=10, options=[{"label": "Small", "priceCents": 10000, "capacity": 2}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    base = keyed(await on_the_phone(teacher))
    whole = await api.get(f"/v1/host/events/{event_id}/roster-summary", headers=base)
    assert whole.status_code == 200, whole.text[:200]
    assert whole.json()["capacity"] == 10
    scoped = await api.get(f"/v1/host/events/{event_id}/roster-summary", headers=base, params={"optionId": option["id"]})
    assert scoped.status_code == 200, scoped.text[:200]
    assert scoped.json()["capacity"] == 2


async def test_host_list_scopes(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": "Scoped Draft",
                "audience": "adults",
                "capacity": 10,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Only", "priceCents": 10000}],
            }
        ),
    )
    draft_id = draft["event"]["id"]
    base = keyed(await on_the_phone(teacher))
    drafts = await api.get("/v1/host/events", headers=base, params={"scope": "drafts"})
    assert drafts.status_code == 200, drafts.text[:200]
    assert any(e["id"] == draft_id for e in drafts.json().get("events", drafts.json().get("items", [])))
    past = await api.get("/v1/host/events", headers=base, params={"scope": "past"})
    assert past.status_code == 200, past.text[:200]
    assert not any(e["id"] == draft_id for e in past.json().get("events", past.json().get("items", [])))


async def test_public_page_signed_out(api: httpx.AsyncClient) -> None:
    _teacher, _headers, _maya, event_id, _option, _reg = await money.camp_world(api, methods=["venmo"])
    page = await api.get(f"/v1/events/{event_id}")
    assert page.status_code == 200, page.text[:200]
    body = page.json()
    assert body.get("signedOutNote")
    assert body.get("family", []) == []


async def test_detail_banner_and_host_photo(api: httpx.AsyncClient) -> None:

    teacher, headers, _maya, event_id, option_id, _reg = await money.camp_world(api, methods=["card", "venmo"])
    dave = await _world.player("Dave Kim")
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": dave_player["id"], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:200]
    [reg_id] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, dave_player["id"]])
    mine = await api.get(f"/v1/registrations/{reg_id['id']}", headers=keyed(await on_the_phone(dave)))
    assert mine.status_code == 200, mine.text[:200]
    assert mine.json()["headline"]["title"] == "Finish paying to keep the spot"
    assert mine.json()["headline"]["tone"] == "warning"
    host_view = await api.get(f"/v1/registrations/{reg_id['id']}", headers=keyed(headers))
    assert host_view.status_code == 200, host_view.text[:200]
    _ = teacher


async def test_hosting_list_shapes(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Draft Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    drafts = await api.get("/v1/host/events", headers=auth, params={"scope": "drafts"})
    assert drafts.status_code == 200, drafts.text[:200]
    [draft] = [e for e in drafts.json()["items"] if e["title"] == "Draft Camp"]
    assert draft["spotsText"] is None
    published = await api.post(f"/v1/host/events/{made.json()['event']['id']}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    at = datetime(2026, 9, 1, tzinfo=UTC)
    result = await lists_svc.hosting_events(_db.db, {"userId": teacher["userId"]}, "upcoming", None, at)
    assert isinstance(result["events"], list)

    in_range = await lists_svc.find_events(_db.db, EventSearch(kind="camp", price_range={"min": 1000, "max": 10000}))
    assert any(e["id"] == made.json()["event"]["id"] for e in in_range)
    out_range = await lists_svc.find_events(_db.db, EventSearch(kind="camp", price_range={"min": 6000, "max": 9000}))
    assert all(e["id"] != made.json()["event"]["id"] for e in out_range)

    empty_prices = await views_svc.event_from_prices(_db.db, [])
    assert empty_prices == {}
    _ = teacher
