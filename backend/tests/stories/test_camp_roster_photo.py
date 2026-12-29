import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _camp(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    camp = await world.camp(
        coach,
        title="Camp",
        audience="all",
        methods=[],
        capacity=10,
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "All days", "priceCents": 0}],
    )
    return {"coach": coach, "event": camp["event"]["id"], "option": camp["options"][0]["id"]}


async def _join(api: httpx.AsyncClient, coach, person) -> None:
    [code] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": code["code"]})
    assert joined.status_code in (200, 201), joined.text[:200]


async def _register(person, event_id: str, option_id: str, consent: bool) -> str:
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    signed = await world.registered(
        person, {"event": {"id": event_id}, "options": [{"id": option_id}]}, optionId=option_id, playerId=player["id"], photoConsent=consent
    )
    return signed["registrations"][0]["id"]


async def _pair(reg_a: str, reg_b: str) -> None:
    await db.db.query("UPDATE event_registrations SET partner_registration_id = $2 WHERE id = $1", [reg_a, reg_b])
    await db.db.query("UPDATE event_registrations SET partner_registration_id = $2 WHERE id = $1", [reg_b, reg_a])


async def test_roster_consent_gating(api: httpx.AsyncClient) -> None:
    made = await _camp(api)
    maya = await world.player("Maya Roster")
    await _join(api, made["coach"], maya)
    reg_maya = await _register(maya, made["event"], made["option"], True)
    nina = await world.player("Nina Roster")
    await _join(api, made["coach"], nina)
    reg_nina = await _register(nina, made["event"], made["option"], False)
    await db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1", [maya["userId"]])
    await db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_nina' WHERE id = $1", [nina["userId"]])
    await _pair(reg_maya, reg_nina)
    found = await api.get(f"/v1/host/events/{made['event']}/registrations", headers=await on_the_phone(made["coach"]))
    assert found.status_code == 200, found.text[:200]
    by_name = {r["playerName"]: r for r in found.json()["items"] if r["playerName"] in ("Maya Roster", "Nina Roster")}
    assert by_name["Maya Roster"]["photoUrl"] == "/api/photos/pho_maya"
    assert by_name["Nina Roster"]["photoUrl"] is None
    assert by_name["Maya Roster"]["partnerPhotoUrl"] is None
    assert by_name["Nina Roster"]["partnerPhotoUrl"] == "/api/photos/pho_maya"


async def test_owner_and_cross_family(api: httpx.AsyncClient) -> None:
    made = await _camp(api)
    maya = await world.player("Maya Own")
    await _join(api, made["coach"], maya)
    reg_maya = await _register(maya, made["event"], made["option"], False)
    dave = await world.player("Dave Own")
    await _join(api, made["coach"], dave)
    reg_dave = await _register(dave, made["event"], made["option"], False)
    await db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1", [maya["userId"]])
    await db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_dave' WHERE id = $1", [dave["userId"]])
    await _pair(reg_maya, reg_dave)
    mine = await api.get(f"/v1/registrations/{reg_maya}", headers=await on_the_phone(maya))
    assert mine.status_code == 200, mine.text[:200]
    assert (mine.json()["playerPhotoUrl"], mine.json()["partnerPhotoUrl"]) == ("/api/photos/pho_maya", "/api/photos/pho_dave")
    zoe = await world.player("Zoe Own")
    await _join(api, made["coach"], zoe)
    assert (await api.get(f"/v1/registrations/{reg_maya}", headers=await on_the_phone(zoe))).status_code == 404
    assert (await api.get(f"/v1/host/events/{made['event']}/registrations", headers=await on_the_phone(zoe))).status_code == 404
