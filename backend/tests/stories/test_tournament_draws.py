from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_match_draw_make_publish_result(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "match",
                "locationName": "Central Park Courts",
                "title": "Open Singles",
                "audience": "adults",
                "capacity": 8,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Singles", "priceCents": 2000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
            }
        ),
    )
    event_id = draft["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    names = ["Maya Chen", "Dave Kim", "Sam Lee", "Jo Park"]
    for name in names:
        person = await _world.player(name)
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option["id"], "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
    made = await api.post(
        f"/v1/host/event-options/{option['id']}/draw",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"format": "single_elimination", "seeding": "random"},
    )
    assert made.status_code in (200, 201), made.text[:300]
    view = made.json()
    assert view["rounds"], view.keys()
    pub = await api.post(
        f"/v1/host/event-options/{option['id']}/draw/publish",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert pub.status_code == 200, pub.text[:200]
    [match] = await _db.db.query("SELECT id FROM event_matches WHERE option_id = $1 AND round = 1 LIMIT 1", [option["id"]])
    [final] = await _db.db.query("SELECT id FROM event_matches WHERE option_id = $1 AND round = 2 LIMIT 1", [option["id"]])
    early = await api.put(
        f"/v1/host/matches/{final['id']}/result",
        headers=keyed(await on_the_phone(teacher)),
        json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 3}]},
    )
    assert early.status_code == 409
    assert early.json()["error"]["details"]["reason"] == "match_not_ready"
    scored = await api.put(
        f"/v1/host/matches/{match['id']}/result",
        headers=keyed(await on_the_phone(teacher)),
        json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 3}]},
    )
    assert scored.status_code == 200, scored.text[:300]
    [done] = await _db.db.query("SELECT winner FROM event_matches WHERE id = $1", [match["id"]])
    assert done["winner"] == "a"
    cleared = await api.delete(f"/v1/host/matches/{match['id']}/result", headers=keyed(await on_the_phone(teacher)))
    assert cleared.status_code == 200, cleared.text[:200]
    [open_] = await _db.db.query("SELECT winner FROM event_matches WHERE id = $1", [match["id"]])
    assert open_["winner"] is None
    extra = await _world.player("Kim Extra")
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE user_id = $1 AND guardian_user_id IS NULL", [extra["userId"]])
    [extra_pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [extra["userId"]])
    late = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(extra)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": extra_pid["id"], "photoConsent": True, "method": "card"},
    )
    assert late.status_code == 403
    assert late.json()["error"]["details"]["reason"] == "draw_made"


async def test_admit_refused_once_draw_started(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "match",
                "locationName": "Central Park Courts",
                "title": "Tight Singles",
                "audience": "adults",
                "capacity": 2,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Singles", "priceCents": 2000, "capacity": 1, "division": {"format": "singles", "gender": "open"}}],
            }
        ),
    )
    event_id = draft["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    for name in ["Maya Chen", "Dave Kim"]:
        person = await _world.player(name)
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option["id"], "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
    [waiter] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND status = 'waitlisted' LIMIT 1", [event_id])
    await _db.db.query("INSERT INTO event_draws (option_id, format, seeding, size) VALUES ($1, 'single_elimination', 'random', 2)", [option["id"]])
    stuck = await api.post(
        f"/v1/host/registrations/{waiter['id']}/admit", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={}
    )
    assert stuck.status_code == 409
    assert stuck.json()["error"]["details"]["reason"] == "draw_made"


async def test_draw_bye_and_walkover(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "match",
                "locationName": "Central Park Courts",
                "title": "Odd Singles",
                "audience": "adults",
                "capacity": 8,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Singles", "priceCents": 2000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
            }
        ),
    )
    event_id = draft["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    regs = []
    for name in ("Maya Chen", "Dave Kim", "Sam Lee"):
        person = await _world.player(name)
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option["id"], "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        regs.append((name, person, signed.json()["registration"]["id"]))
    made = await api.post(
        f"/v1/host/event-options/{option['id']}/draw",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"format": "single_elimination", "seeding": "random"},
    )
    assert made.status_code in (200, 201), made.text[:300]
    byes = await _db.db.query("SELECT entry_a AS a, entry_b AS b, winner FROM event_matches WHERE option_id = $1 AND outcome = 'bye'", [option["id"]])
    assert byes, "odd draw has a bye"
    assert [(b["a"] != "bye", b["b"] != "bye", b["winner"]) for b in byes] == [(True, False, "a")]
    walk = await api.post(
        f"/v1/host/registrations/{regs[0][2]}/withdraw",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"reason": "hurt"},
    )
    assert walk.status_code in (200, 201), walk.text[:200]
    [status] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [regs[0][2]])
    assert status["status"] == "withdrawn"
