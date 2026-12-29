import copy
import datetime as _dt
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.service.event_internals import parse_instant
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_host_updates_event_title(api: httpx.AsyncClient) -> None:
    _teacher, headers, _maya, event_id, _option, _reg = await money.camp_world(api, methods=["venmo"])
    base = keyed(headers)
    got = await api.get(f"/v1/host/events/{event_id}", headers=base)
    assert got.status_code == 200, got.text[:200]
    patched = await api.patch(f"/v1/host/events/{event_id}", headers=base, json={"title": "Renamed Camp"})
    assert patched.status_code == 200, patched.text[:200]
    [row] = await _db.db.query("SELECT title FROM events WHERE id = $1", [event_id])
    assert row["title"] == "Renamed Camp"
    listed = await api.get("/v1/host/events", headers=base, params={"scope": "upcoming"})
    assert listed.status_code == 200, listed.text[:200]
    assert any(e["id"] == event_id for e in listed.json().get("events", listed.json().get("items", [])))


async def test_host_update_guards(api: httpx.AsyncClient) -> None:
    _teacher, headers, _maya, event_id, _option, _reg = await money.camp_world(api, methods=["venmo"])
    base = keyed(headers)
    both = await api.post(
        f"/v1/host/events/{event_id}/update-preview",
        headers=base,
        json={"pricing": {"mode": "full", "priceCents": 5000}, "options": [{"label": "X", "priceCents": 5000}]},
    )
    assert both.status_code == 400
    assert both.json()["error"]["details"]["reason"] == "pricing_invalid"
    empty = await api.patch(f"/v1/host/events/{event_id}", headers=base, json={"methods": []})
    assert empty.status_code == 400
    assert empty.json()["error"]["details"]["reason"] == "no_payment_method"

    free_teacher = await money.coach(api, name="Coach Free")
    free_made = await _world.camp(free_teacher, title="Free Camp", methods=[], options=[{"label": "Only", "priceCents": 0}])
    free_id = free_made["event"]["id"]
    [free_option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [free_id])
    free_maya = await _world.player("Free Maya")
    [free_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [free_maya["userId"]])

    joined = await api.post(
        f"/v1/events/{free_id}/registrations",
        headers={**keyed(await on_the_phone(free_maya)), "Idempotency-Key": uuid4().hex},
        json={"optionId": free_option["id"], "playerId": free_player["id"], "photoConsent": True},
    )
    assert joined.status_code in (200, 201), joined.text[:200]
    locked = await api.patch(
        f"/v1/host/events/{free_id}",
        headers=keyed(await on_the_phone(free_teacher)),
        json={"methods": ["venmo"], "options": [{"id": free_option["id"], "label": "Only", "priceCents": 5000}]},
    )
    assert locked.status_code == 409
    assert locked.json()["error"]["details"]["reason"] == "free_locked"
    match_teacher = await money.coach(api, name="Coach Match", card=True)
    match_base = keyed(await on_the_phone(match_teacher))
    match_made = await api.post(
        "/v1/host/events",
        headers={**match_base, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Update Match",
            "capacity": 32,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [
                {
                    "label": "Rated",
                    "priceCents": 2000,
                    "capacity": 8,
                    "division": {"format": "singles", "gender": "open", "level": {"system": "ntrp", "min": 3.0, "max": 4.5}},
                }
            ],
        },
    )
    assert match_made.status_code in (200, 201), match_made.text[:200]
    match_id = match_made.json()["event"]["id"]
    priced_match = await api.patch(f"/v1/host/events/{match_id}", headers=match_base, json={"pricing": {"mode": "full", "priceCents": 5000}})
    assert priced_match.status_code == 400, priced_match.text[:200]
    assert priced_match.json()["error"]["details"]["reason"] == "pricing_invalid"
    bring_match = await api.patch(f"/v1/host/events/{match_id}", headers=match_base, json={"bring": "Rackets"})
    assert bring_match.status_code == 400, bring_match.text[:200]
    assert bring_match.json()["error"]["details"]["reason"] == "bring_invalid"
    leveled = await api.patch(f"/v1/host/events/{match_id}", headers=match_base, json={"title": "Update Match Two"})
    assert leveled.status_code == 200, leveled.text[:200]
    shown = (await api.get(f"/v1/host/events/{match_id}", headers=match_base)).json()
    assert shown["options"][0]["division"]["level"]["min"] == 3.0
    camp_leveled = await api.patch(f"/v1/host/events/{event_id}", headers=base, json={"level": {"system": "ntrp", "min": 2.5, "max": 4.0}})
    assert camp_leveled.status_code == 200, camp_leveled.text[:200]
    camp_shown = (await api.get(f"/v1/host/events/{event_id}", headers=base)).json()
    assert camp_shown["event"]["level"]["min"] == 2.5
    camp_renamed = await api.patch(f"/v1/host/events/{event_id}", headers=base, json={"title": "Renamed Camp"})
    assert camp_renamed.status_code == 200, camp_renamed.text[:200]
    camp_again = (await api.get(f"/v1/host/events/{event_id}", headers=base)).json()
    assert camp_again["event"]["level"]["min"] == 2.5


async def test_event_create_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))

    def _camp(**over: object) -> dict:
        body: dict = {
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Guard Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        }
        body.update(over)
        return copy.deepcopy(body)

    async def _refused(body: dict, reason: str, status: int = 400) -> None:
        answer = await api.post("/v1/host/events", headers={**auth, "Idempotency-Key": uuid4().hex}, json=body)
        assert answer.status_code == status, answer.text[:200]
        if status != 404:
            assert answer.json()["error"]["details"]["reason"] == reason, answer.text[:200]

    await _refused(_camp(level={"min": 3.0}), "level_invalid")
    await _refused(_camp(level={"system": "utr", "min": 99.0}), "level_invalid")
    await _refused(_camp(level={"system": "ntrp", "min": 4.0, "max": 2.0}), "level_invalid")
    await _refused(_camp(level={"requireLinkedRating": True}), "level_invalid")
    await _refused(_camp(courtId="crt_missing"), "not_found", 404)
    await _refused(_camp(ageMin=10, ageMax=5), "age_invalid")
    await _refused(_camp(options=[{"label": "Big", "priceCents": 5000, "capacity": 99}]), "option_invalid")
    match_body = _camp(
        kind="match",
        options=[{"label": "Div", "priceCents": 2000, "capacity": 8, "division": {"format": "singles", "gender": "open", "ageMin": 30, "ageMax": 10}}],
    )
    await _refused(match_body, "age_invalid")
    juniors_body = _camp(
        kind="match",
        audience="juniors",
        options=[{"label": "Div", "priceCents": 2000, "capacity": 8, "division": {"format": "singles", "gender": "men"}}],
    )
    await _refused(juniors_body, "division_invalid")
    priced_body = _camp(pricing={"mode": "full", "priceCents": 5000})
    del priced_body["options"]
    priced = await api.post("/v1/host/events", headers={**auth, "Idempotency-Key": uuid4().hex}, json=priced_body)
    assert priced.status_code in (200, 201), priced.text[:200]
    priced_id = priced.json()["event"]["id"]
    per_day = await api.patch(
        f"/v1/host/events/{priced_id}", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"pricing": {"mode": "per_day", "pricePerDayCents": 1000}}
    )
    assert per_day.status_code == 200, per_day.text[:200]
    assert per_day.json()["event"]["pricing"] == {"mode": "per_day", "pricePerDayCents": 1000}
    assert [(o["label"], o["priceCents"]) for o in per_day.json()["options"]] == [("Whole camp", 3000)]
    plain = await api.post("/v1/host/events", headers={**auth, "Idempotency-Key": uuid4().hex}, json=_camp())
    assert plain.status_code in (200, 201), plain.text[:200]
    plain_id = plain.json()["event"]["id"]
    unsupported = await api.patch(
        f"/v1/host/events/{plain_id}", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"pricing": {"mode": "full", "priceCents": 6000}}
    )
    assert unsupported.status_code == 409, unsupported.text[:200]
    assert unsupported.json()["error"]["details"]["reason"] == "pricing_unsupported"
    _ = teacher


async def test_event_schedule_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))

    def _camp(**over: object) -> dict:
        body: dict = {
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Schedule Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        }
        body.update(over)
        return copy.deepcopy(body)

    async def _refused(body: dict, reason: str) -> None:
        answer = await api.post("/v1/host/events", headers={**auth, "Idempotency-Key": uuid4().hex}, json=body)
        assert answer.status_code == 400, answer.text[:200]
        assert answer.json()["error"]["details"]["reason"] == reason, answer.text[:200]

    bad_dates = {"startDate": _world.in_days(12), "endDate": _world.in_days(10), "startTime": "09:00", "endTime": "12:00"}
    await _refused(_camp(schedule=bad_dates), "schedule_invalid")
    bad_times = {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "12:00", "endTime": "09:00"}
    await _refused(_camp(schedule=bad_times), "schedule_invalid")
    await _refused(
        _camp(schedule={"startDate": _world.in_days(10), "endDate": _world.in_days(200), "startTime": "09:00", "endTime": "12:00"}), "schedule_invalid"
    )
    monday = next(day for day in map(_world.in_days, range(10, 17)) if _world.api_weekday(day) == 1)
    await _refused(_camp(schedule={"startDate": monday, "endDate": monday, "startTime": "09:00", "endTime": "12:00", "weekdays": [2]}), "schedule_empty")
    await _refused(_camp(options=[{"label": "Dated", "priceCents": 5000, "dates": ["2099-01-01"]}]), "option_invalid")
    _ = teacher


def test_parse_instant_branches() -> None:

    assert parse_instant(None) is None
    moment = _dt.datetime(2026, 9, 1, 10, 0, tzinfo=_dt.UTC)
    assert parse_instant(moment) is moment
    assert parse_instant("2026-09-01T10:00:00+00:00") == moment


async def test_event_edit_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Edit Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo", "cash"],
            "options": [
                {"label": "Alpha", "priceCents": 5000, "capacity": 8},
                {"label": "Beta", "priceCents": 5000, "capacity": 8},
                {"label": "Gamma", "priceCents": 5000, "capacity": 8},
            ],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    full = (await api.get(f"/v1/host/events/{event_id}", headers=auth)).json()
    alpha = next(o for o in full["options"] if o["label"] == "Alpha")
    beta = next(o for o in full["options"] if o["label"] == "Beta")
    gamma = next(o for o in full["options"] if o["label"] == "Gamma")

    async def _join(name: str, option_id: str) -> str:
        person = await _world.player(name)
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option_id, "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        return signed.json()["registration"]["id"]

    maya = await _join("Maya Chen", alpha["id"])
    for i, name in enumerate(["Dave Kim", "Sam Lee", "Jo Park", "Al King"]):
        await _join(name, alpha["id"] if i % 2 == 0 else beta["id"])
    for name in ["Bo Hill", "Cy Lane", "Dee Fox", "Eli Day", "Fay Lin"]:
        await _join(name, beta["id"] if len(name) % 2 == 0 else alpha["id"])
    ghost = await api.patch(
        f"/v1/host/events/{event_id}",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={"options": [{"id": "eop_missing", "label": "Ghost", "priceCents": 5000}]},
    )
    assert ghost.status_code == 404, ghost.text[:200]
    drop = await api.patch(
        f"/v1/host/events/{event_id}",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "options": [
                {"id": alpha["id"], "label": "Alpha", "priceCents": 5000, "capacity": 8},
                {"id": beta["id"], "label": "Beta", "priceCents": 5000, "capacity": 8},
            ]
        },
    )
    assert drop.status_code == 200, drop.text[:200]
    labels = [o["label"] for o in (await api.get(f"/v1/host/events/{event_id}", headers=auth)).json()["options"]]
    assert labels == ["Alpha", "Beta"]
    _ = gamma
    tight = await api.patch(f"/v1/host/events/{event_id}", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"capacity": 8})
    assert tight.status_code == 409, tight.text[:200]
    assert tight.json()["error"]["details"]["reason"] == "capacity_below_taken"
    assert "busiest day; capacity" in tight.json()["error"]["message"]
    squeeze = await api.patch(
        f"/v1/host/events/{event_id}",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "options": [
                {"id": alpha["id"], "label": "Alpha", "priceCents": 5000, "capacity": 4},
                {"id": beta["id"], "label": "Beta", "priceCents": 5000, "capacity": 8},
            ]
        },
    )
    assert squeeze.status_code == 409, squeeze.text[:200]
    assert squeeze.json()["error"]["details"]["reason"] == "capacity_below_taken"
    methods = await api.patch(f"/v1/host/events/{event_id}", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"methods": ["cash"]})
    assert methods.status_code == 200, methods.text[:200]
    notes = await _db.db.query("SELECT title FROM notifications WHERE kind = 'event.location_changed' AND link LIKE $1", [f"%{maya}%"])
    assert len(notes) >= 1
    _ = teacher
