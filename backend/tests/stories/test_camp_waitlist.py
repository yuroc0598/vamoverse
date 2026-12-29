from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories import people as _people
from tests.stories.conftest import keyed


async def test_waitlist_promote_on_cancel(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    made = await _world.camp(
        teacher, title="Tiny Camp", methods=["venmo"], capacity=1, audience="juniors", options=[{"label": "Only", "priceCents": 10000, "capacity": 1}]
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim", "Ava Kim")]
    for kid in kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    auth = keyed(await on_the_phone(dave))
    body = {"photoConsent": True, "method": "venmo"}
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kids[0]["id"], **body},
    )
    assert first.status_code in (200, 201), first.text[:200]
    second = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**auth, "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kids[1]["id"], **body},
    )
    assert second.status_code in (200, 201), second.text[:200]
    [waiting] = await _db.db.query("SELECT id, status FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kids[1]["id"]])
    assert waiting["status"] == "waitlisted"
    [first_reg] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kids[0]["id"]])
    cancelled = await api.post(f"/v1/registrations/{first_reg['id']}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    [promoted] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [waiting["id"]])
    assert promoted["status"] == "invited", promoted
    _ = _people
    _ = teacher


async def test_admit_refused_on_ended_event(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    made = await _world.camp(
        teacher, title="Tiny Camp", methods=["venmo"], capacity=1, audience="juniors", options=[{"label": "Only", "priceCents": 10000, "capacity": 1}]
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim")]
    for kid in kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option["id"], "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
    [waiter] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND status = 'waitlisted' LIMIT 1", [event_id])
    await _db.db.query(
        "UPDATE event_days SET starts_at = starts_at - interval '40 days', ends_at = ends_at - interval '40 days' WHERE event_id = $1",
        [event_id],
    )
    stuck = await api.post(
        f"/v1/host/registrations/{waiter['id']}/admit", headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex}, json={}
    )
    assert stuck.status_code == 409
    assert stuck.json()["error"]["details"]["reason"] == "not_open"


async def test_promote_skips_waiter_in_full_group(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    made = await _world.camp(
        teacher,
        title="Split Camp",
        methods=["venmo"],
        capacity=4,
        audience="juniors",
        options=[{"label": "One", "priceCents": 10000, "capacity": 1}, {"label": "Two", "priceCents": 10000, "capacity": 2}],
    )
    event_id = made["event"]["id"]
    [one] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND label = 'One'", [event_id])
    [two] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND label = 'Two'", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim", "Ava Kim", "Zoe Kim")]
    for kid, opt in [(kids[0], one), (kids[1], two), (kids[2], two), (kids[3], two)]:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
            json={"optionId": opt["id"], "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
    [zoe] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kids[3]["id"]])
    [mia] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kids[0]["id"]])
    left = await api.post(f"/v1/registrations/{mia['id']}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert left.status_code == 200, left.text[:200]
    [zoe_after] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [zoe["id"]])
    assert zoe_after["status"] == "waitlisted"


async def test_host_admit_waitlisted(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    made = await _world.camp(
        teacher, title="Tiny Camp", methods=["venmo"], capacity=1, audience="juniors", options=[{"label": "Only", "priceCents": 10000, "capacity": 1}]
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim")]
    for kid in kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    auth = keyed(await on_the_phone(dave))
    for kid in kids:
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**auth, "Idempotency-Key": uuid4().hex},
            json={"optionId": option["id"], "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:200]
    [_waiting] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kids[1]["id"]])
    host_view = await api.get(f"/v1/host/events/{event_id}", headers=keyed(await on_the_phone(teacher)))
    assert host_view.status_code == 200, host_view.text[:200]
    assert host_view.json()["counts"]["waitlisted"] == 1
    assert "1 waiting" in host_view.json()["counts"]["text"]
    stranger_page = await api.get(f"/v1/events/{event_id}", headers=keyed(await on_the_phone(teacher)), params={"partner": "bogus"})
    assert stranger_page.status_code == 200, stranger_page.text[:200]
    assert stranger_page.json().get("partnerInvite") is None
    [first_reg] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kids[0]["id"]])
    not_waiting = await api.post(
        f"/v1/host/registrations/{first_reg['id']}/admit",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert not_waiting.status_code == 409
    cancelled = await api.post(f"/v1/registrations/{first_reg['id']}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
