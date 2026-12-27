import httpx

from app.core import db
from app.domains.find.service.player_visibility import adult_visible_users
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_setup import _fresh, _new


async def test_open_setup_providers_are_found(api: httpx.AsyncClient, database: db.Db) -> None:
    stranger = await world.player("Sam Search")
    sheaders = await on_the_phone(stranger)
    cases = [
        ("coach", {"offersCoaching": True}, None),
        ("hitter", {"offersHitting": True}, None),
        ("both", {"offersCoaching": True, "offersHitting": True}, None),
        (
            "bothkid",
            {"offersCoaching": True, "offersHitting": True, "booksForKids": True},
            [{"displayName": "Kid Found", "birthYear": 2016, "guardianConsent": True}],
        ),
    ]
    names = []
    for tag, offers, kids in cases:
        _, phone = await _fresh(api, f"find{tag}")
        body = {"displayName": f"Casey {tag}", "adult": True, "playsTennis": False, **offers}
        if kids:
            body["kids"] = kids
        done = await api.post("/v1/me/onboarding", headers=_new(phone), json=body)
        assert done.status_code == 200, tag
        names.append(f"Casey {tag}")
    _, skip_phone = await _fresh(api, "findskip")
    skipped = await api.post("/v1/me/setup/later", headers=_new(skip_phone), json={"adult": True, "roles": ["coach"]})
    assert skipped.status_code == 200
    await database.query("UPDATE users SET display_name = 'Player' WHERE email = 'findskip@example.com'")

    async def _found(query: str) -> list[str]:
        found = await api.post("/v1/people/search", headers=sheaders, json={"query": query})
        assert found.status_code == 200, found.text[:200]
        return [r["name"] for r in found.json()["results"]]

    for name in names:
        assert name in await _found(name), name
    assert "Player" not in await _found("Player")
    rows = await database.query("SELECT id, display_name FROM users WHERE email LIKE 'find%@example.com'")
    by_name = {r["display_name"]: r["id"] for r in rows}
    ids = [by_name[name] for name in names] + [by_name["Player"]]
    assert await adult_visible_users(database, stranger["userId"], False, ids) == set(ids[:4])
    coach_headers = await on_the_phone(await world.coach("Carl Context"))
    seen = await api.get(f"/v1/coach/client-context/{ids[0]}", headers=coach_headers)
    assert (seen.status_code, seen.json()) == (200, {"client": None})
    assert (await api.get(f"/v1/coach/client-context/{by_name['Player']}", headers=coach_headers)).status_code == 404
