from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories import people as _people
from tests.stories.conftest import keyed


async def test_host_move_guards(api: httpx.AsyncClient) -> None:

    _teacher, headers, maya, event_id, option_id, reg_id = await money.camp_world(api, methods=["venmo"], two_days=True)
    [other] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND id <> $2 LIMIT 1", [event_id, option_id])
    base = keyed(headers)
    targets = await api.get(f"/v1/host/registrations/{reg_id}/move-targets", headers=base)
    assert targets.status_code == 200, targets.text[:200]
    same = await api.post(f"/v1/host/registrations/{reg_id}/move", headers={**base, "Idempotency-Key": uuid4().hex}, json={"toOptionId": option_id})
    assert same.status_code in (400, 403, 404)
    moved = await api.post(f"/v1/host/registrations/{reg_id}/move", headers={**base, "Idempotency-Key": uuid4().hex}, json={"toOptionId": other["id"]})
    assert moved.status_code == 200, moved.text[:300]
    retry = await api.post(f"/v1/host/registrations/{reg_id}/move", headers={**base, "Idempotency-Key": uuid4().hex}, json={"toOptionId": other["id"]})
    assert retry.status_code == 200, retry.text[:200]
    assert retry.json()["registration"]["registrationId"] == moved.json()["registration"]["registrationId"]

    _t3, _h3, _m3, _e3, _o3, _c3 = await money.camp_world(api, methods=["card", "venmo"], two_days=True)
    dave3 = await _world.player("Dave Kim")
    [dave3_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave3["userId"]])
    held_signed = await api.post(
        f"/v1/events/{_e3}/registrations",
        headers={**keyed(await on_the_phone(dave3)), "Idempotency-Key": uuid4().hex},
        json={"optionId": _o3, "playerId": dave3_player["id"], "photoConsent": True, "method": "card"},
    )
    assert held_signed.status_code in (200, 201), held_signed.text[:200]
    [held_reg] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [_e3, dave3_player["id"]])
    [other3] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND id <> $2 LIMIT 1", [_e3, _o3])
    not_confirmed = await api.post(
        f"/v1/host/registrations/{held_reg['id']}/move", headers={**keyed(_h3), "Idempotency-Key": uuid4().hex}, json={"toOptionId": other3["id"]}
    )
    assert not_confirmed.status_code == 409
    body = moved.json()
    new_id = body.get("registration", {}).get("registrationId", body.get("registrationId"))

    ghost = await api.post(f"/v1/host/registrations/{new_id}/move", headers={**base, "Idempotency-Key": uuid4().hex}, json={"toOptionId": "eop_missing"})
    assert ghost.status_code == 404
    [maya_player] = await _db.db.query("SELECT player_id FROM event_registrations WHERE id = $1", [reg_id])
    second = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": maya_player["player_id"], "photoConsent": True, "method": "venmo"},
    )
    assert second.status_code in (200, 201), second.text[:200]
    twin = await api.post(f"/v1/host/registrations/{new_id}/move", headers={**base, "Idempotency-Key": uuid4().hex}, json={"toOptionId": option_id})
    assert twin.status_code == 409
    assert twin.json()["error"]["details"]["reason"] == "already_registered"
    assert new_id is not None and new_id != reg_id, body
    [row] = await _db.db.query("SELECT option_id FROM event_registrations WHERE id = $1", [new_id])
    assert row["option_id"] == other["id"]
    _ = _people
    _ = maya


async def test_move_into_full_option_shows_full_confirm(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex")
    made = await _world.camp(
        teacher,
        title="Full Camp",
        methods=["venmo"],
        capacity=2,
        audience="juniors",
        options=[{"label": "One", "priceCents": 10000, "capacity": 1}, {"label": "Two", "priceCents": 10000, "capacity": 1}],
    )
    event_id = made["event"]["id"]
    opts = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY label", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim")]
    for kid, opt in zip(kids, opts, strict=True):
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
            json={"optionId": opt["id"], "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
    [reg_b] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kids[1]["id"]])
    targets = await api.get(f"/v1/host/registrations/{reg_b['id']}/move-targets", headers=keyed(await on_the_phone(teacher)))
    assert targets.status_code == 200, targets.text[:200]
    full_target = next(t for t in targets.json()["targets"] if t["optionId"] == opts[0]["id"])
    assert full_target["full"] is True
    assert "is full (1 spot)" in full_target["confirm"]
    assert full_target["allowed"] is True
    [mia_reg] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kids[0]["id"]])
    marked = await api.post(f"/v1/host/registrations/{mia_reg['id']}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    no_refund = await api.post(
        f"/v1/host/registrations/{mia_reg['id']}/move",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"toOptionId": opts[1]["id"]},
    )
    assert no_refund.status_code == 400
    assert no_refund.json()["error"]["details"]["reason"] == "refund_required"
    tiny = await _world.camp(
        teacher,
        title="Daily Camp",
        methods=["venmo"],
        capacity=1,
        audience="juniors",
        schedule={"startDate": _world.in_days(10), "endDate": _world.in_days(13), "startTime": "09:00", "endTime": "12:00"},
        options=[
            {"label": "Whole", "priceCents": 10000, "capacity": 1},
            {"label": "Two", "priceCents": 10000, "capacity": 1, "dates": [_world.in_days(10), _world.in_days(11)]},
        ],
    )
    tiny_id = tiny["event"]["id"]
    [whole_opt] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND label = 'Whole'", [tiny_id])
    [two_opt] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND label = 'Two'", [tiny_id])
    sam = await _world.player("Sam Lee")
    sam_kids = [await _world.junior(sam, name, _world.current_year() - 10) for name in ("Zoe Lee", "Max Lee")]
    for kid in sam_kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    first = await api.post(
        f"/v1/events/{tiny_id}/registrations",
        headers={**keyed(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex},
        json={"optionId": whole_opt["id"], "playerId": sam_kids[0]["id"], "photoConsent": True, "method": "venmo"},
    )
    assert first.status_code in (200, 201), first.text[:200]
    second = await api.post(
        f"/v1/events/{tiny_id}/registrations",
        headers={**keyed(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex},
        json={"optionId": two_opt["id"], "playerId": sam_kids[1]["id"], "photoConsent": True, "method": "venmo"},
    )
    assert second.status_code in (200, 201), second.text[:200]
    [two_reg] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND option_id = $2", [tiny_id, two_opt["id"]])
    early_targets = await api.get(f"/v1/host/registrations/{two_reg['id']}/move-targets", headers=keyed(await on_the_phone(teacher)))
    assert early_targets.status_code == 409
    assert early_targets.json()["error"]["details"]["reason"] == "not_confirmed"
    admitted = await api.post(
        f"/v1/host/registrations/{two_reg['id']}/admit", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={}
    )
    assert admitted.status_code == 200, admitted.text[:200]
    [offer] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [two_reg["id"]])
    assert offer["status"] == "invited"
    claimed = await api.post(
        f"/v1/events/{tiny_id}/registrations",
        headers={**keyed(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex},
        json={"optionId": two_opt["id"], "playerId": sam_kids[1]["id"], "photoConsent": True, "method": "venmo"},
    )
    assert claimed.status_code in (200, 201), claimed.text[:200]
    assert claimed.json()["registration"]["status"] == "confirmed"
    tiny_targets = await api.get(f"/v1/host/registrations/{two_reg['id']}/move-targets", headers=keyed(await on_the_phone(teacher)))
    assert tiny_targets.status_code == 200, tiny_targets.text[:200]
    whole = next(t for t in tiny_targets.json()["targets"] if t["optionId"] == whole_opt["id"])
    assert whole["full"] is True
    assert "daily limit" in whole["confirm"]
    gone = await api.post(f"/v1/registrations/{two_reg['id']}/cancel", headers=keyed(await on_the_phone(sam)), json={})
    assert gone.status_code == 200, gone.text[:200]
    moved_gone = await api.post(
        f"/v1/host/registrations/{two_reg['id']}/move",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"toOptionId": whole_opt["id"]},
    )
    assert moved_gone.status_code == 409
    assert moved_gone.json()["error"]["details"]["reason"] == "not_confirmed"
