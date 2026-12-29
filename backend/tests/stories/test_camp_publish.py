from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_delete_event_with_signups_refused(api: httpx.AsyncClient) -> None:
    _teacher, headers, _maya, event_id, _option, _reg = await money.camp_world(api, methods=["venmo"])
    denied = await api.delete(f"/v1/host/events/{event_id}", headers=keyed(headers))
    assert denied.status_code == 403, denied.text[:200]
    assert denied.json()["error"]["details"]["reason"] == "not_allowed"


async def test_publish_draft_without_days_refused(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": "Dayless",
                "audience": "adults",
                "capacity": 10,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(-10), "endDate": _world.in_days(-10), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Only", "priceCents": 10000}],
            }
        ),
    )
    event_id = draft["event"]["id"]
    published = await api.post(
        f"/v1/host/events/{event_id}/publish",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert published.status_code == 400
    assert published.json()["error"]["details"]["reason"] == "schedule_empty"


async def test_day_plan_post_and_guards(api: httpx.AsyncClient) -> None:

    _teacher, headers, _maya, event_id, _option, _reg = await money.camp_world(api, methods=["venmo"])
    base = keyed(headers)
    [day] = await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [event_id])
    bad = await api.post(
        f"/v1/host/events/{event_id}/days/{day['id']}/plan/post",
        headers={**base, "Idempotency-Key": uuid4().hex},
        json={"skills": ["flying"], "note": None},
    )
    assert bad.status_code == 400
    long_note = await api.post(
        f"/v1/host/events/{event_id}/days/{day['id']}/plan/post",
        headers={**base, "Idempotency-Key": uuid4().hex},
        json={"skills": ["forehand"], "note": "x" * 121},
    )
    assert long_note.status_code in (400, 422)
    ok = await api.post(
        f"/v1/host/events/{event_id}/days/{day['id']}/plan/post",
        headers={**base, "Idempotency-Key": uuid4().hex},
        json={"skills": ["forehand"], "note": "Bring water"},
    )
    assert ok.status_code == 200, ok.text[:200]
    missing = await api.post(
        f"/v1/host/events/{event_id}/days/day_missing/plan/post",
        headers={**base, "Idempotency-Key": uuid4().hex},
        json={"skills": ["forehand"], "note": None},
    )
    assert missing.status_code == 404


async def test_publish_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Stale Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    event_id = made.json()["event"]["id"]
    await _db.db.query(
        "UPDATE event_days SET starts_at = starts_at - interval '15 days', ends_at = ends_at - interval '15 days', status = 'scheduled' WHERE event_id = $1",
        [event_id],
    )
    stale = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert stale.status_code == 400, stale.text[:200]
    assert stale.json()["error"]["details"]["reason"] == "schedule_empty"
    await _db.db.query(
        "UPDATE event_days SET starts_at = starts_at + interval '18 days', ends_at = ends_at + interval '18 days' WHERE event_id = $1", [event_id]
    )
    first = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert first.status_code == 200, first.text[:200]
    [threads] = await _db.db.query("SELECT count(*)::int AS n FROM conversations WHERE event_id = $1 AND kind = 'event'", [event_id])
    assert threads["n"] == 1
    second = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert second.status_code == 200, second.text[:200]
    assert second.json()["event"]["status"] == "published"
    [threads_after] = await _db.db.query("SELECT count(*)::int AS n FROM conversations WHERE event_id = $1 AND kind = 'event'", [event_id])
    assert threads_after["n"] == 1
    _ = teacher
