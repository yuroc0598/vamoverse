import httpx

from app.core import db
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone


async def test_a_coach_page_shows_themselves(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    settings = (
        await api.patch(
            "/v1/coach/settings",
            headers=coach,
            json={"headline": "Topspin specialist", "bio": "Ten years", "listed": True},
        )
    ).json()
    added = (
        await api.post(
            "/v1/coach/certifications",
            headers={**coach, "Idempotency-Key": "page-cert-1"},
            json={"name": "USPTA", "yearEarned": 2020},
        )
    ).json()
    assert (settings["headline"], settings["listed"], added["name"]) == ("Topspin specialist", True, "USPTA")
    page = await api.get(f"/v1/coaches/{settings['slug']}")
    assert page.status_code == 200, page.text[:200]
    provider = page.json()["provider"]
    assert (provider["headline"], [cert["name"] for cert in provider["certifications"]]) == ("Topspin specialist", ["USPTA"])
    payer = await world.player("Payer Pat")
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    [plrow] = await db.db.query("SELECT id, user_id FROM players WHERE user_id = $1", [payer["userId"]])
    await join_coach(payer, prow["code"], plrow["id"])
    context = (await api.get(f"/v1/coach/client-context/{plrow['user_id']}", headers=coach)).json()
    assert context["client"]["playerId"] == plrow["id"]
