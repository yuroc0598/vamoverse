from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_doubles_pair_and_unpair(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "match",
                "locationName": "Central Park Courts",
                "title": "Doubles Night",
                "audience": "adults",
                "capacity": 8,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Doubles", "priceCents": 2000, "capacity": 8, "division": {"format": "doubles", "gender": "open"}}],
            }
        ),
    )
    event_id = draft["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    regs = []
    for name in ("Maya Chen", "Dave Kim"):
        person = await _world.player(name)
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option["id"], "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        regs.append(signed.json()["registration"]["id"])
    paired = await api.post(
        f"/v1/host/registrations/{regs[0]}/pair",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"partnerRegistrationId": regs[1]},
    )
    assert paired.status_code == 204, paired.text[:200]
    [a, b] = await _db.db.query("SELECT id, partner_registration_id AS p FROM event_registrations WHERE id = ANY($1)", [regs])
    assert {a["id"]: a["p"], b["id"]: b["p"]} == {regs[0]: regs[1], regs[1]: regs[0]}
    unpaired = await api.post(
        f"/v1/host/registrations/{regs[0]}/unpair",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert unpaired.status_code == 204, unpaired.text[:200]
    [a2] = await _db.db.query("SELECT partner_registration_id AS p FROM event_registrations WHERE id = $1", [regs[0]])
    assert a2["p"] is None

    lonely = await api.post(
        f"/v1/host/registrations/{regs[0]}/unpair",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert lonely.status_code == 409
    assert lonely.json()["error"]["details"]["reason"] == "not_paired"
    ghost = await api.post(
        "/v1/host/registrations/reg_missing/unpair",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert ghost.status_code == 404


async def test_pair_guards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "match",
                "locationName": "Central Park Courts",
                "title": "Pair Night",
                "audience": "adults",
                "capacity": 8,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [
                    {"label": "Solo", "priceCents": 2000, "capacity": 2, "division": {"format": "doubles", "gender": "open"}},
                    {"label": "Duo", "priceCents": 2000, "capacity": 8, "division": {"format": "doubles", "gender": "open"}},
                ],
            }
        ),
    )
    event_id = draft["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [solo] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND label = 'Solo'", [event_id])
    [duo] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND label = 'Duo'", [event_id])

    async def _join(name: str, option_id: str) -> str:
        person = await _world.player(name)
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        [pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option_id, "playerId": pid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
        return signed.json()["registration"]["id"], person

    maya, maya_person = await _join("Maya Chen", solo["id"])
    ann, _ = await _join("Ann Ray", solo["id"])
    dave, dave_person = await _join("Dave Kim", solo["id"])
    sam, _ = await _join("Sam Lee", duo["id"])
    jo, _ = await _join("Jo Park", duo["id"])
    await _join("Al King", duo["id"])
    await _join("Bo Hill", duo["id"])
    [dave_status] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [dave])
    assert dave_status["status"] == "waitlisted"
    _ = ann
    base = keyed(await on_the_phone(teacher))
    counts = (await api.get(f"/v1/host/events/{event_id}", headers=base)).json()["counts"]
    assert counts["waitlisted"] == 1
    assert "waiting" in counts["text"]
    self_pair = await api.post(f"/v1/host/registrations/{maya}/pair", headers={**base, "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": maya})
    assert self_pair.status_code == 400
    assert self_pair.json()["error"]["details"]["reason"] == "pair_invalid"
    ghost = await api.post(
        f"/v1/host/registrations/{maya}/pair", headers={**base, "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": "reg_missing"}
    )
    assert ghost.status_code == 404
    cross = await api.post(f"/v1/host/registrations/{maya}/pair", headers={**base, "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": sam})
    assert cross.status_code == 400
    assert cross.json()["error"]["details"]["reason"] == "pair_invalid"
    waiting = await api.post(f"/v1/host/registrations/{maya}/pair", headers={**base, "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": dave})
    assert waiting.status_code == 409
    assert waiting.json()["error"]["details"]["reason"] == "pair_invalid"
    duo_pair = await api.post(f"/v1/host/registrations/{sam}/pair", headers={**base, "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": jo})
    assert duo_pair.status_code == 204, duo_pair.text[:200]
    others = await _db.db.query(
        "SELECT id FROM event_registrations WHERE event_id = $1 AND option_id = $2 AND partner_registration_id IS NULL AND status = 'confirmed'",
        [event_id, duo["id"]],
    )
    assert len(others) == 2
    duo_pair2 = await api.post(
        f"/v1/host/registrations/{others[0]['id']}/pair", headers={**base, "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": others[1]["id"]}
    )
    assert duo_pair2.status_code == 204, duo_pair2.text[:200]
    drawn = await api.post(
        f"/v1/host/event-options/{duo['id']}/draw",
        headers={**base, "Idempotency-Key": uuid4().hex},
        json={"format": "single_elimination", "seeding": "random"},
    )
    assert drawn.status_code in (200, 201), drawn.text[:300]
    locked = await api.post(f"/v1/host/registrations/{sam}/unpair", headers={**base, "Idempotency-Key": uuid4().hex}, json={})
    assert locked.status_code == 409
    assert locked.json()["error"]["details"]["reason"] == "draw_made"
    start2 = _world.in_days(14)
    end2 = _world.in_days(15)
    second = await api.post(
        "/v1/host/events",
        headers={**base, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Second Night",
            "audience": "adults",
            "capacity": 32,
            "schedule": {"startDate": start2, "endDate": end2, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Solo", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
        },
    )
    assert second.status_code in (200, 201), second.text[:300]
    second_id = second.json()["event"]["id"]
    crossed = await api.get(f"/v1/events/{second_id}/options/{duo['id']}/draw", headers=base)
    assert crossed.status_code == 404
    [coach_pid] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [teacher["userId"]])
    bogus = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"optionId": solo["id"], "playerId": coach_pid["id"], "photoConsent": True, "method": "venmo", "partner": {"inviteCode": "bogus"}},
    )
    assert bogus.status_code == 400
    assert bogus.json()["error"]["details"]["reason"] == "partner_invalid"
    [ann_row] = await _db.db.query(
        "SELECT id FROM event_registrations WHERE event_id = $1 AND option_id = $2 AND id <> $3 ORDER BY created_at, id LIMIT 1", [event_id, solo["id"], maya]
    )
    ann_id = ann_row
    solo_pair = await api.post(
        f"/v1/host/registrations/{maya}/pair",
        headers={**base, "Idempotency-Key": uuid4().hex},
        json={"partnerRegistrationId": ann_id["id"]},
    )
    assert solo_pair.status_code == 204, solo_pair.text[:200]
    [code] = await _db.db.query("SELECT partner_invite_code AS c FROM event_registrations WHERE id = $1", [maya])
    taken = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"optionId": solo["id"], "playerId": coach_pid["id"], "photoConsent": True, "method": "venmo", "partner": {"inviteCode": code["c"]}},
    )
    assert taken.status_code == 409
    assert taken.json()["error"]["details"]["reason"] == "partner_taken"
    gone = await api.post(f"/v1/registrations/{maya}/cancel", headers=keyed(await on_the_phone(maya_person)), json={})
    assert gone.status_code == 200, gone.text[:200]
    [ann_after] = await _db.db.query("SELECT partner_registration_id AS p FROM event_registrations WHERE id = $1", [ann])
    assert ann_after["p"] is None
    declined = await api.post(f"/v1/registrations/{dave}/decline", headers=keyed(await on_the_phone(dave_person)), json={})
    assert declined.status_code == 200, declined.text[:200]
    [dave_status] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [dave])
    assert dave_status["status"] == "declined"
    _ = teacher


async def test_link_pair_notifies_once_per_family(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    draft = await host_events.create_event(
        _db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "match",
                "locationName": "Central Park Courts",
                "title": "Junior Doubles",
                "audience": "juniors",
                "capacity": 8,
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["venmo"],
                "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "options": [{"label": "Doubles", "priceCents": 2000, "capacity": 8, "division": {"format": "doubles", "gender": "open"}}],
            }
        ),
    )
    event_id = draft["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim")]
    for kid in kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kids[0]["id"], "photoConsent": True, "method": "venmo"},
    )
    assert first.status_code in (200, 201), first.text[:300]
    [code] = await _db.db.query("SELECT partner_invite_code AS c FROM event_registrations WHERE id = $1", [first.json()["registration"]["id"]])
    second = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kids[1]["id"], "photoConsent": True, "method": "venmo", "partner": {"inviteCode": code["c"]}},
    )
    assert second.status_code in (200, 201), second.text[:300]
    notes = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.paired'", [dave["userId"]])
    assert len(notes) == 1
    eli = await _world.junior(dave, "Eli Kim", _world.current_year() - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [eli["id"]])
    fourth = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": eli["id"], "optionId": option["id"], "lookingForPartner": True}], "photoConsent": True, "method": "venmo"},
    )
    assert fourth.status_code in (200, 201), fourth.text[:300]
    [flag] = await _db.db.query("SELECT looking_for_partner AS f FROM event_registrations WHERE id = $1", [fourth.json()["registration"]["id"]])
    assert flag["f"] is True
    [eli_code] = await _db.db.query("SELECT partner_invite_code AS c FROM event_registrations WHERE id = $1", [fourth.json()["registration"]["id"]])
    ava = await _world.junior(dave, "Ava Kim", _world.current_year() - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [ava["id"]])
    third = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": ava["id"], "optionId": option["id"], "partnerCode": eli_code["c"]}], "photoConsent": True, "method": "venmo"},
    )
    assert third.status_code in (200, 201), third.text[:300]
    paired = await _db.db.query(
        "SELECT partner_registration_id AS p FROM event_registrations WHERE id IN ($1, $2)",
        [third.json()["registration"]["id"], fourth.json()["registration"]["id"]],
    )
    assert all(r["p"] for r in paired)
    [mia_code] = await _db.db.query("SELECT partner_invite_code AS c FROM event_registrations WHERE id = $1", [first.json()["registration"]["id"]])
    assert mia_code["c"] is not None
    linked = await api.get(f"/v1/events/{event_id}", params={"partner": mia_code["c"]})
    assert linked.status_code == 200, linked.text[:200]
    assert linked.json()["partnerInvite"] is not None
    assert linked.json()["partnerInvite"]["valid"] is False
    _ = teacher
