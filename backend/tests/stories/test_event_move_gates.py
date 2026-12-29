from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.stories import people
from tests.stories.conftest import keyed


async def test_unconfirmed_signup_cannot_switch_options(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await people.make_camp(
        api,
        coach,
        ["venmo"],
        audience="juniors",
        capacity=4,
        options=[{"label": "Whole camp", "priceCents": 27000}, {"label": "Two days", "priceCents": 15000}],
    )
    parent = await world.player("Dave Rivera")
    kid = await world.junior(parent, "Leo Kim", int(world.today()[:4]) - 11)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])

    asked = await request_connection(_db.db, parent, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    made = await api.post(
        f"/v1/host/events/{camp['event_id']}/options/{camp['option_id']}/invites",
        headers=keyed(coach),
        json={"playerId": kid["id"]},
    )
    assert made.status_code in (200, 201), made.text[:300]
    [other] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 AND id <> $2", [camp["event_id"], camp["option_id"]])
    moved = await api.post(
        f"/v1/host/registrations/{made.json()['registrationId']}/move",
        headers={**keyed(coach), "Idempotency-Key": uuid4().hex},
        json={"toOptionId": other["id"]},
    )
    assert moved.status_code == 409, moved.text[:300]
    assert moved.json()["error"]["details"]["reason"] == "not_confirmed"
