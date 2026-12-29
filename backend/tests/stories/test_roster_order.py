import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_camp_roster_ties_break_by_id(api: httpx.AsyncClient) -> None:
    teacher, _headers, _dave, event_id, option_id, _order, _regs = await money.camp_order(api, methods=["venmo"], price_cents=27000)
    zed_parent = await world.player("Zed Parent")
    amy_parent = await world.player("Amy Parent")
    for parent, name in ((zed_parent, "Zed Kay"), (amy_parent, "Amy Kay")):
        kid = await world.junior(parent, name, int(world.today()[:4]) - 10)
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(await on_the_phone(parent)),
            json={"entries": [{"playerId": kid["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
        )
        assert signed.status_code in (200, 201), signed.text[:300]
    await _db.db.query("UPDATE event_registrations SET created_at = '2027-01-01T00:00:00Z' WHERE event_id = $1", [event_id])

    async def order() -> list[str]:
        got = await api.get(f"/v1/host/events/{event_id}/registrations", headers=keyed(await on_the_phone(teacher)))
        assert got.status_code == 200, got.text[:200]
        return [r["registrationId"] for r in got.json()["items"]]

    first = await order()
    assert len(first) >= 2
    assert sorted(first) == first
    assert await order() == first
