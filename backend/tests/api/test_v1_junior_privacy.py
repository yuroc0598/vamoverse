from uuid import uuid4

import httpx

from app.core import db
from app.domains.accounts.types import Actor
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _guardian_with_junior(api: httpx.AsyncClient, guardian_name: str, junior_name: str) -> tuple[Actor, dict[str, str], str]:
    guardian_actor = await world.player(guardian_name)
    guardian = await on_the_phone(guardian_actor)
    body = {"displayName": junior_name, "birthDate": "2016-05-06", "guardianConsent": True, "level": {"tier": "red_ball"}}
    junior = (await api.post("/v1/players", headers=_new(guardian), json=body)).json()["id"]
    return guardian_actor, guardian, junior


async def _book_junior(api: httpx.AsyncClient, teacher: Actor, guardian, guardian_actor: Actor, junior: str) -> tuple[str, str]:
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, audience="all")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    made = await api.post("/v1/bookings", headers={**guardian, "Idempotency-Key": uuid4().hex}, json={"sessionId": row["id"], "playerIds": [junior]})
    assert made.status_code == 201, made.text[:200]
    mine = (await api.get("/v1/bookings", headers=guardian, params={"scope": "upcoming"})).json()
    assert mine["items"]
    return row["id"], mine["items"][0]["id"]


async def test_booking_shows_junior_only_to_owner_and_coach(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Rosa Rostercoach")
    guardian_actor, guardian, junior = await _guardian_with_junior(api, "Rita Roster", "Rory Rosterkid")
    _, booking_id = await _book_junior(api, teacher, guardian, guardian_actor, junior)
    stranger = await on_the_phone(await world.player("Uri Uninvited"))
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=stranger)).status_code == 404
    own = await api.get(f"/v1/bookings/{booking_id}", headers=guardian)
    assert own.status_code == 200 and "Rory Rosterkid" in own.text
    coach = await on_the_phone(teacher)
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=coach)
    assert seen.status_code == 200 and "Rory Rosterkid" in seen.text


async def test_roster_stays_with_the_sessions_coach(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Tina Teamcoach")
    guardian_actor, guardian2, junior = await _guardian_with_junior(api, "Gus Roster2", "Gert Rosterkid2")
    session_id, _ = await _book_junior(api, teacher, guardian2, guardian_actor, junior)
    other = await world.coach("Otto Othercoach")
    other_phone = await on_the_phone(other)
    assert (await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=other_phone)).status_code == 404
    coach = await on_the_phone(teacher)
    roster = (await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach)).json()
    juniors = [entry for entry in roster["items"] if entry.get("junior")]
    assert juniors and juniors[0]["playerName"] == "Gert Rosterkid2"


async def test_public_lists_never_name_juniors(api: httpx.AsyncClient) -> None:
    guardian_actor = await world.player("Wendy Wideopen")
    guardian = await on_the_phone(guardian_actor)
    await api.patch("/v1/me/privacy", headers=guardian, json={"findByName": "everyone"})
    unique = f"Zed Junior{uuid4().hex[:6]}"
    await api.post("/v1/players", headers=_new(guardian), json={"displayName": unique, "birthYear": 2017, "guardianConsent": True})
    stranger = await on_the_phone(await world.player("Sam Snoop"))
    bodies = [
        (await api.get("/v1/search", params={"q": "Zed"})).text,
        (await api.get("/v1/sessions", params={"q": "Zed"})).text,
        (await api.get("/v1/coaches", params={"q": "Zed"})).text,
        (await api.post("/v1/people/search", headers=stranger, json={"query": unique})).text,
    ]
    assert all(unique not in body for body in bodies)
    named = (await api.post("/v1/people/search", headers=stranger, json={"query": "Wendy Wideopen"})).text
    assert unique not in named
