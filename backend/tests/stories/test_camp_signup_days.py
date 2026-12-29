from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_withdrawal_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Withdraw Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])

    async def _join(name: str) -> tuple[dict, str]:
        person = await _world.player(name)
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option["id"], "playerId": pid["id"], "photoConsent": True, "method": "card"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        return person, signed.json()["registration"]["id"]

    maya, maya_reg = await _join("Maya Chen")
    _, dave_reg = await _join("Dave Kim")
    checkout = await api.post(f"/v1/registrations/{maya_reg}/checkout", headers=keyed(await on_the_phone(maya)), json={})
    assert checkout.status_code == 200, checkout.text[:200]
    gone = await api.post(f"/v1/registrations/{maya_reg}/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert gone.status_code == 200, gone.text[:200]
    [open_co] = await _db.db.query(
        "SELECT count(*)::int AS n FROM payments WHERE registration_id = $1 AND mode = 'checkout' AND status = 'pending'", [maya_reg]
    )
    assert open_co["n"] == 0
    stuck = await api.post(f"/v1/host/registrations/{maya_reg}/remove", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"refund": "none"})
    assert stuck.status_code == 409, stuck.text[:200]
    assert stuck.json()["error"]["details"]["reason"] == "already_closed"
    withdraw = await api.post(f"/v1/host/registrations/{dave_reg}/withdraw", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert withdraw.status_code == 403, withdraw.text[:200]
    assert withdraw.json()["error"]["details"]["reason"] == "not_allowed"
    match_made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Withdraw Match",
            "capacity": 32,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Solo", "priceCents": 2000, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
        },
    )
    assert match_made.status_code in (200, 201), match_made.text[:200]
    match_id = match_made.json()["event"]["id"]
    match_pub = await api.post(f"/v1/host/events/{match_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert match_pub.status_code == 200, match_pub.text[:200]
    [match_opt] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [match_id])
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    [match_pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    match_signed = await api.post(
        f"/v1/events/{match_id}/registrations",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"optionId": match_opt["id"], "playerId": match_pid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert match_signed.status_code in (200, 201), match_signed.text[:200]
    match_reg = match_signed.json()["registration"]["id"]
    match_gone = await api.post(f"/v1/registrations/{match_reg}/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert match_gone.status_code == 200, match_gone.text[:200]
    closed_withdraw = await api.post(
        f"/v1/host/registrations/{match_reg}/withdraw", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"reason": "no show"}
    )
    assert closed_withdraw.status_code == 409, closed_withdraw.text[:200]
    assert closed_withdraw.json()["error"]["details"]["reason"] == "already_closed"
    whole = await api.post(f"/v1/host/events/{event_id}/cancel", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"})
    assert whole.status_code == 200, whole.text[:200]
    past = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Past Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert past.status_code in (200, 201), past.text[:200]
    past_id = past.json()["event"]["id"]
    past_pub = await api.post(f"/v1/host/events/{past_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert past_pub.status_code == 200, past_pub.text[:200]
    [past_opt] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [past_id])
    past_person = await _world.player("Past Pam")
    [past_pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [past_person["userId"]])
    past_signed = await api.post(
        f"/v1/events/{past_id}/registrations",
        headers={**keyed(await on_the_phone(past_person)), "Idempotency-Key": uuid4().hex},
        json={"optionId": past_opt["id"], "playerId": past_pid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert past_signed.status_code in (200, 201), past_signed.text[:200]
    past_reg = past_signed.json()["registration"]["id"]
    await _db.db.query(
        "UPDATE event_days SET starts_at = starts_at - interval '15 days', ends_at = ends_at - interval '15 days', status = 'scheduled' WHERE event_id = $1",
        [past_id],
    )
    late_cancel = await api.post(f"/v1/registrations/{past_reg}/cancel", headers=keyed(await on_the_phone(past_person)), json={})
    assert late_cancel.status_code == 200, late_cancel.text[:200]
    assert late_cancel.json()["registration"]["status"] == "late_cancelled"
    assert late_cancel.json()["summary"] == "Cancelled. Everyone involved was told. Late fee $50. $0 came off your bill."
    draft = await api.post(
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
    assert draft.status_code in (200, 201), draft.text[:200]
    draft_cancel = await api.post(
        f"/v1/host/events/{draft.json()['event']['id']}/cancel", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
    )
    assert draft_cancel.status_code == 403, draft_cancel.text[:200]
    _ = teacher


async def test_signup_day_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Day Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [
                {"label": "Whole camp", "priceCents": 9000},
                {"label": "First day", "priceCents": 3000, "dates": [_world.in_days(10)]},
            ],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    full = (await api.get(f"/v1/host/events/{event_id}", headers=auth)).json()
    days = full["days"]
    assert len(days) == 3
    one = next(o for o in full["options"] if o["label"] == "First day")
    maya = await _world.player("Maya Chen")
    [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"optionId": one["id"], "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:200]
    reg_id = signed.json()["registration"]["id"]
    outside = await api.post(f"/v1/registrations/{reg_id}/days/{days[1]['id']}/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert outside.status_code == 400, outside.text[:200]
    assert outside.json()["error"]["details"]["reason"] == "not_included"
    ghost = await api.post(f"/v1/registrations/{reg_id}/days/day_missing/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert ghost.status_code == 404, ghost.text[:200]
    closed = await api.post(f"/v1/registrations/{reg_id}/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert closed.status_code == 200, closed.text[:200]
    shut = await api.post(f"/v1/registrations/{reg_id}/days/{days[0]['id']}/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert shut.status_code == 409, shut.text[:200]
    assert shut.json()["error"]["details"]["reason"] == "not_cancellable"
    [whole] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND label = 'Whole camp'", [event_id])
    maya2 = await _world.player("Maya Two")
    [pid2] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya2["userId"]])
    signed2 = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya2)), "Idempotency-Key": uuid4().hex},
        json={"optionId": whole["id"], "playerId": pid2["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed2.status_code in (200, 201), signed2.text[:200]
    reg2 = signed2.json()["registration"]["id"]
    mid = await api.post(f"/v1/registrations/{reg2}/days/{days[1]['id']}/cancel", headers=keyed(await on_the_phone(maya2)), json={})
    assert mid.status_code == 200, mid.text[:200]
    assert mid.json()["remainingDays"] == 2
    repeat = await api.post(f"/v1/registrations/{reg2}/days/{days[1]['id']}/cancel", headers=keyed(await on_the_phone(maya2)), json={})
    assert repeat.status_code == 400, repeat.text[:200]
    assert repeat.json()["error"]["details"]["reason"] == "not_included"
    host_cut = await api.post(f"/v1/host/events/{event_id}/days/{days[2]['id']}/cancel", headers=keyed(auth), json={"reasonKey": "weather"})
    assert host_cut.status_code == 200, host_cut.text[:200]
    assert (host_cut.json()["notified"], host_cut.json()["owedReducedCents"]) == (1, 3000)
    assert host_cut.json()["summary"] == "Cancelled. Everyone is told."
    maya3 = await _world.player("Maya Three")
    [pid3] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya3["userId"]])
    signed3 = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya3)), "Idempotency-Key": uuid4().hex},
        json={"optionId": whole["id"], "playerId": pid3["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed3.status_code in (200, 201), signed3.text[:200]
    reg3 = signed3.json()["registration"]["id"]
    await _db.db.query(
        "UPDATE event_days SET starts_at = now() - interval '3 days', ends_at = now() + interval '3 days', status = 'scheduled' WHERE id = $1",
        [days[2]["id"]],
    )
    started = await api.post(f"/v1/registrations/{reg3}/days/{days[2]['id']}/cancel", headers=keyed(await on_the_phone(maya3)), json={})
    assert started.status_code == 409, started.text[:200]
    assert started.json()["error"]["details"]["reason"] == "started"
    await _db.db.query(
        "UPDATE event_days SET starts_at = now() + interval '12 days', ends_at = now() + interval '13 days', status = 'scheduled' WHERE id = $1",
        [days[2]["id"]],
    )
    closed2 = await api.post(f"/v1/registrations/{reg2}/cancel", headers=keyed(await on_the_phone(maya2)), json={})
    assert closed2.status_code == 200, closed2.text[:200]
    mid_shut = await api.post(f"/v1/registrations/{reg2}/days/{days[2]['id']}/cancel", headers=keyed(await on_the_phone(maya2)), json={})
    assert mid_shut.status_code == 409, mid_shut.text[:200]
    assert mid_shut.json()["error"]["details"]["reason"] == "not_cancellable"
    _ = teacher


async def test_signup_day_cancelled(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    auth = keyed(await on_the_phone(teacher))
    made = await api.post(
        "/v1/host/events",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Probe Camp",
            "capacity": 30,
            "audience": "adults",
            "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [
                {"label": "Whole camp", "priceCents": 6000},
                {"label": "Day two", "priceCents": 3000, "dates": [_world.in_days(11)]},
            ],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**auth, "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    full = (await api.get(f"/v1/host/events/{event_id}", headers=auth)).json()
    day2 = full["days"][1]
    cut = await api.post(
        f"/v1/host/events/{event_id}/days/{day2['id']}/cancel", headers={**auth, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
    )
    assert cut.status_code == 200, cut.text[:200]
    two = next(o for o in full["options"] if o["label"] == "Day two")
    maya = await _world.player("Maya Chen")
    [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"optionId": two["id"], "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:200]
    reg_id = signed.json()["registration"]["id"]
    [state] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert state["status"] == "waitlisted"
    gone_day = await api.post(f"/v1/registrations/{reg_id}/days/{day2['id']}/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert gone_day.status_code == 409, gone_day.text[:200]
    assert gone_day.json()["error"]["details"]["reason"] == "not_cancellable"
    _ = teacher
