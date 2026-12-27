import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

PASTED = "Zoe Tran, +1 415 555 0111\nBob Ray, 415-555-55555555\nMaya Chen, maya@example.com"


async def test_one_wrong_number_never_stops_the_list(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await on_the_phone(await world.coach("Alex Rivera"))
    seen = await api.post("/v1/coach/client-invites/preview", headers=coach, json={"text": PASTED})
    assert seen.status_code == 200, seen.text[:300]
    counts = seen.json()
    assert (counts["ready"], counts["repeated"], counts["already"], counts["skipped"]) == (2, 0, 0, ["Bob Ray, 415-555-55555555"])
    saved = await api.post("/v1/coach/client-invites", headers=keyed(coach), json={"text": PASTED})
    assert saved.status_code == 201, saved.text[:300]
    assert (saved.json()["added"], saved.json()["skipped"], saved.json()["failed"]) == (2, ["Bob Ray, 415-555-55555555"], [])
    rows = await db.db.query("SELECT name FROM client_invites ORDER BY name")
    assert [r["name"] for r in rows] == ["Maya Chen", "Zoe Tran"]
