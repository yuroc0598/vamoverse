import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import coach, player


async def test_same_tabs_for_everyone(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, maya_headers = await player("Maya Chen")
    _, dave_headers = await player("Dave Kim")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Leo Kim", "birthYear": world.current_year() - 10, "guardianConsent": True},
    )
    assert kid.status_code == 201, kid.text[:300]
    _, sam_headers = await coach("Sam Okafor")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(sam_headers), json={"offersHitting": True, "offersCoaching": False})
    assert hitting.status_code == 200, hitting.text[:200]
    _, alex_headers = await coach("Alex Rivera")
    for headers in (maya_headers, dave_headers, sam_headers, alex_headers):
        me = await api.get("/v1/auth/session", headers=headers)
        assert me.status_code == 200, me.text[:200]
        assert [(t["key"], t["label"]) for t in me.json()["tabs"]] == [
            ("calendar", "Calendar"),
            ("chat", "Chat"),
            ("find", "Find"),
            ("me", "Me"),
        ]
    assert maya["userId"] is not None


async def test_me_page_has_no_crew(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    page = await api.get("/v1/me", headers=teacher_headers)
    assert page.status_code == 200, page.text[:300]
    assert "crew" not in page.text.lower()
    assert "/crew" not in page.text
