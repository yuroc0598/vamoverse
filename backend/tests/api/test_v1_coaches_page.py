from uuid import uuid4

import httpx

from app.core import db
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone


async def test_a_coach_page_shows_offer_lengths_and_own_court_order(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Olga Offers")
    headers = await on_the_phone(teacher)
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, hitting_minutes = 90, rate_private_cents = 10000, rate_hitting_cents = 5000 WHERE id = $1",
        [teacher["providerId"]],
    )
    lesson = await world.lesson(teacher, durationMinutes=90)
    await db.db.query("UPDATE offerings SET repeat_weekdays = '{6}', visibility = 'public', status = 'active' WHERE id = $1", [lesson["offering"]["id"]])
    for name in ("Zebra Court", "Alpha Court"):
        assert (await api.post("/v1/coach/courts", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"name": name})).status_code == 201
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    page = (await api.get(f"/v1/coaches/{row['slug']}", headers=headers)).json()
    assert [(g["offeringId"], g["durationMinutes"]) for g in page["groups"]] == [(lesson["offering"]["id"], 90)]
    assert [g["subtitle"] for g in page["groups"]] == ["Saturdays 6–7:30 PM"]
    assert [c["name"] for c in page["courts"]] == ["Zebra Court", "Alpha Court"]
    assert [(p["label"], p["durationMinutes"]) for p in page["prices"]] == [("Private", 60), ("Paid hitting", 90)]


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
    await db.db.query("UPDATE users SET about_me = 'Old intro' WHERE id = $1", [teacher["userId"]])
    page = (await api.get(f"/v1/coaches/{settings['slug']}")).json()["provider"]
    assert (page["bio"], page["aboutMe"]) == ("Ten years", "Ten years")
    [stored] = await db.db.query("SELECT about_me FROM users WHERE id = $1", [teacher["userId"]])
    assert stored["about_me"] == "Old intro"
    payer = await world.player("Payer Pat")
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    [plrow] = await db.db.query("SELECT id, user_id FROM players WHERE user_id = $1", [payer["userId"]])
    await join_coach(payer, prow["code"], plrow["id"])
    context = (await api.get(f"/v1/coach/client-context/{plrow['user_id']}", headers=coach)).json()
    assert context["client"]["playerId"] == plrow["id"]
