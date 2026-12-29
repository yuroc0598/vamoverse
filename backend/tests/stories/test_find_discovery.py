import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, player, player_id


async def hitting_coach(api: httpx.AsyncClient, name: str, **settings) -> tuple[dict, dict]:
    teacher, headers = await coach(name)
    patched = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"offersHitting": True, "offersCoaching": False, **settings})
    assert patched.status_code == 200, patched.text[:200]
    return teacher, headers


async def test_hitters_listed_by_soonest_opening_with_area_and_type_filters(api: httpx.AsyncClient, database: db.Db) -> None:
    soon, soon_headers = await hitting_coach(api, "Sam Soon", homeArea="Fremont", rateHittingCents=6000)
    later, _ = await hitting_coach(api, "Lee Later", homeArea="San Jose")
    cora, cora_headers = await coach("Cora Coach")
    coaching_only = await api.patch("/v1/coach/settings", headers=keyed(cora_headers), json={"offersHitting": False})
    assert coaching_only.status_code == 200, coaching_only.text[:200]
    _, hidden_headers = await hitting_coach(api, "Hidden Hitter")
    unlisted = await api.patch("/v1/coach/settings", headers=keyed(hidden_headers), json={"listed": False})
    assert unlisted.status_code == 200, unlisted.text[:200]
    soon_lesson = await world.lesson(soon, kind="hitting", capacity=1, startDate=world.in_days(1))
    later_lesson = await world.lesson(later, kind="hitting", capacity=1, startDate=world.in_days(5))
    await world.lesson(cora, title="Fremont 3.5 Clinic", capacity=6, startDate=world.in_days(2))
    assert soon_lesson["offering"]["id"] and later_lesson["offering"]["id"]

    soon_player = await player_id(soon["userId"])
    rated = await api.patch(f"/v1/players/{soon_player}", headers=keyed(soon_headers), json={"utrSingles": 9.5})
    assert rated.status_code == 200, rated.text[:200]
    hitters = await api.get("/v1/coaches", params={"type": "hitting"})
    assert [h["name"] for h in hitters.json()["items"]] == ["Sam Soon", "Lee Later"]
    assert hitters.json()["items"][0]["ownUtr"] == 9.5
    assert hitters.json()["items"][0]["rateHittingCents"] == 6000
    assert hitters.json()["items"][0]["openSessions"] == 1
    san_jose = await api.get("/v1/coaches", params={"type": "hitting", "area": "san jose"})
    assert [h["name"] for h in san_jose.json()["items"]] == ["Lee Later"]
    coaching = await api.get("/v1/coaches", params={"type": "coaching"})
    assert [h["name"] for h in coaching.json()["items"]] == ["Cora Coach"]
    clinics = await api.get("/v1/sessions", params={"query": "clinic"})
    assert [s["title"] for s in clinics.json()["items"]] == ["Fremont 3.5 Clinic"]


async def test_full_sessions_leave_find(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Coach")
    lesson = await world.lesson(teacher, capacity=2, title="Small clinic")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    mina, _ = await player("Mina")
    bob, _ = await player("Bob")
    await book(api, mina, row["id"])
    found = await api.get("/v1/sessions")
    assert len(found.json()["items"]) == 1
    await book(api, bob, row["id"])
    found = await api.get("/v1/sessions")
    assert found.json()["items"] == []
