from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events
from app.domains.events.service import lists as lists_svc
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories import people as _people
from tests.stories.conftest import keyed


async def test_camp_invite_guards(api: httpx.AsyncClient) -> None:

    teacher, headers, _maya, event_id, option_id, _reg = await money.camp_world(api, methods=["venmo"])

    other, other_headers = await _people.coach("Sam Coach")
    dave = await _world.player("Dave Kim")
    await _people.make_client(api, teacher, dave)
    [me] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    body = {"playerId": me["id"]}
    stranger = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(other_headers), json=body)
    assert stranger.status_code == 403
    bad_option = await api.post(f"/v1/host/events/{event_id}/options/opt_missing/invites", headers=keyed(headers), json=body)
    assert bad_option.status_code == 404
    first = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(headers), json=body)
    assert first.status_code in (200, 201), first.text[:200]
    dup = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(headers), json=body)
    assert dup.status_code == 409
    assert dup.json()["error"]["details"]["reason"] == "already_invited"
    invite_reg_id = first.json()["registrationId"]

    reminded = await api.post(
        f"/v1/host/registrations/{invite_reg_id}/remind-invite",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
    )
    assert reminded.status_code == 200, reminded.text[:200]
    cancelled_invite = await api.post(
        f"/v1/host/registrations/{invite_reg_id}/cancel-invite",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
    )
    assert cancelled_invite.status_code == 200, cancelled_invite.text[:200]
    gone = await api.post(
        f"/v1/host/registrations/{invite_reg_id}/cancel-invite",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
    )
    assert gone.status_code == 409
    assert gone.json()["error"]["details"]["reason"] == "not_invited"
    _ = other


async def test_phone_invite_guards(api: httpx.AsyncClient) -> None:
    teacher, headers, _maya, event_id, option_id, _reg = await money.camp_world(api, methods=["venmo"])
    base = keyed(headers)
    bad = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/phone-invites", headers=base, json={"phone": "12", "name": "X"})
    assert bad.status_code in (400, 422)
    bad_option = await api.post(f"/v1/host/events/{event_id}/options/opt_missing/phone-invites", headers=base, json={"phone": "+14155550100", "name": "X"})
    assert bad_option.status_code == 404
    ok = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/phone-invites", headers=base, json={"phone": "+14155550100", "name": "Ava"})
    assert ok.status_code in (200, 201), ok.text[:200]
    assert ok.json()["ok"] is True
    _ = teacher


async def test_cohost_invite_accept_decline(api: httpx.AsyncClient) -> None:

    teacher, headers, _maya, event_id, _option, _reg = await money.camp_world(api, methods=["venmo"])
    sam, sam_headers = await _people.coach("Sam Coach")
    invited = await api.post(
        f"/v1/host/events/{event_id}/hosts",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={"userId": sam["userId"]},
    )
    assert invited.status_code in (200, 201), invited.text[:200]
    declined = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(sam_headers), json={"accept": False})
    assert declined.status_code == 204, declined.text[:200]
    [row] = await _db.db.query("SELECT status FROM event_hosts WHERE event_id = $1 AND user_id = $2", [event_id, sam["userId"]])
    assert row["status"] == "declined"
    invited2 = await api.post(
        f"/v1/host/events/{event_id}/hosts",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={"userId": sam["userId"]},
    )
    assert invited2.status_code in (200, 201), invited2.text[:200]
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(sam_headers), json={"accept": True})
    assert accepted.status_code == 204, accepted.text[:200]
    rows = await _db.db.query("SELECT status FROM event_hosts WHERE event_id = $1 AND user_id = $2", [event_id, sam["userId"]])
    assert sorted(r["status"] for r in rows) == ["accepted", "declined"]
    _ = teacher


async def test_cohost_invite_guards(api: httpx.AsyncClient) -> None:

    teacher, headers, _maya, event_id, _option, _reg = await money.camp_world(api, methods=["venmo"])
    base = keyed(headers)
    empty = await api.post(f"/v1/host/events/{event_id}/hosts", headers={**base, "Idempotency-Key": uuid4().hex}, json={})
    assert empty.status_code in (400, 422)
    ghost = await api.post(f"/v1/host/events/{event_id}/hosts", headers={**base, "Idempotency-Key": uuid4().hex}, json={"userId": "usr_missing"})
    assert ghost.status_code == 404
    sam, _sam_headers = await _people.coach("Sam Coach")
    first = await api.post(f"/v1/host/events/{event_id}/hosts", headers={**base, "Idempotency-Key": uuid4().hex}, json={"userId": sam["userId"]})
    assert first.status_code == 201, first.text[:200]
    dup = await api.post(f"/v1/host/events/{event_id}/hosts", headers={**base, "Idempotency-Key": uuid4().hex}, json={"userId": sam["userId"]})
    assert dup.status_code == 409
    assert dup.json()["error"]["details"]["reason"] == "already_host"
    host_id = first.json()["hostId"]
    allowed = await api.post(f"/v1/host/events/{event_id}/hosts/{host_id}/allow", headers={**base, "Idempotency-Key": uuid4().hex}, json={})
    assert allowed.status_code == 404
    missing_allow = await api.post(f"/v1/host/events/{event_id}/hosts/eho_missing/allow", headers={**base, "Idempotency-Key": uuid4().hex}, json={})
    assert missing_allow.status_code == 404
    missing_deny = await api.post(f"/v1/host/events/{event_id}/hosts/eho_missing/deny", headers={**base, "Idempotency-Key": uuid4().hex}, json={})
    assert missing_deny.status_code == 404
    missing_remove = await api.delete(f"/v1/host/events/{event_id}/hosts/eho_missing", headers={**base, "Idempotency-Key": uuid4().hex})
    assert missing_remove.status_code == 404, missing_remove.text[:200]
    [creator] = await _db.db.query("SELECT user_id AS u FROM event_hosts WHERE event_id = $1 AND role = 'creator'", [event_id])
    self_invite = await api.post(f"/v1/host/events/{event_id}/hosts", headers={**base, "Idempotency-Key": uuid4().hex}, json={"userId": creator["u"]})
    assert self_invite.status_code == 409, self_invite.text[:200]
    assert self_invite.json()["error"]["details"]["reason"] == "already_host"
    sam_headers = _sam_headers
    [now] = await _db.db.query("SELECT now()::text AS at")
    decline = await api.post(
        f"/v1/host/events/{event_id}/host-invite/respond", headers={**keyed(sam_headers), "Idempotency-Key": uuid4().hex}, json={"accept": False}
    )
    assert decline.status_code == 204, decline.text[:200]
    accepted_notes = await _db.db.query(
        "SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'event.host_accepted' AND created_at > $2::timestamptz",
        [teacher["userId"], now["at"]],
    )
    assert accepted_notes == []
    _ = teacher


async def test_event_list_invited_state(api: httpx.AsyncClient) -> None:

    teacher, headers, _maya, event_id, option_id, _reg = await money.camp_world(api, methods=["venmo"])
    dave = await _world.player("Dave Kim")
    await _people.make_client(api, teacher, dave)
    [me] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    invited = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(headers), json={"playerId": me["id"]})
    assert invited.status_code in (200, 201), invited.text[:200]

    await _db.db.query(
        "INSERT INTO notifications (id, user_id, kind, title, body, link) VALUES ($1, $2, 'invite.event', 'Invite', 'Body', $3)",
        [uuid4().hex, dave["userId"], f"/e/{event_id}"],
    )
    states = await lists_svc.my_event_states(_db.db, dave["userId"], [event_id])
    assert states == {event_id: "invited"}
    page = await api.get("/v1/coaches/coach-alex/schedule", headers=keyed(await on_the_phone(dave)))
    assert page.status_code == 200, page.text[:200]
    cards = page.json().get("events", [])
    mine = [c for c in cards if c.get("id") == event_id]
    assert mine and mine[0].get("mine") == "invited", [c.get("mine") for c in mine]
    _ = teacher


async def test_publish_delivers_waiting_invites(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": "Draft Camp",
                "audience": "adults",
                "capacity": 10,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Only", "priceCents": 10000}],
            }
        ),
    )
    event_id = draft["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    [phone] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [dave["userId"]])
    held = await api.post(
        f"/v1/host/events/{event_id}/options/{option['id']}/phone-invites",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"phone": phone["phone"], "name": "Dave"},
    )
    assert held.status_code in (200, 201), held.text[:200]
    published = await api.post(
        f"/v1/host/events/{event_id}/publish",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert published.status_code == 200, published.text[:200]
    [invite_reg] = await _db.db.query("SELECT status FROM event_registrations WHERE event_id = $1 AND booked_by_user_id = $2", [event_id, dave["userId"]])
    assert invite_reg["status"] == "invited"
