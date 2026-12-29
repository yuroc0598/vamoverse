import re

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _pair(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    await db.db.query("UPDATE providers SET rate_private_cents = 8000, private_minutes = 60 WHERE id = $1", [coach["providerId"]])
    await db.db.query("INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 3, '09:00', '12:00')", [coach["providerId"]])
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]])
    parent = await world.player("Dave Kim")
    kid = await world.junior(parent, "Noah Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    offering = await world.lesson(coach, capacity=4, startTime="09:00", audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[kid["id"]])
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"playerId": kid["id"]})
    assert started.status_code in (200, 201), started.text[:200]
    return {"coach": coach, "slug": row["slug"], "parent": parent, "kid": kid, "thread_id": started.json()["threadId"]}


async def _invite_code(api: httpx.AsyncClient, coach: dict) -> str:
    page = await api.get("/v1/coach/invite-page", headers=await on_the_phone(coach))
    assert page.status_code == 200, page.text[:200]
    match = re.search(r"invite=([0-9a-f]+)", page.json()["inviteUrl"])
    assert match
    return match.group(1)


async def _join(api: httpx.AsyncClient, parent: dict, code: str, player_id: str | None = None) -> None:
    body = {"code": code}
    if player_id is not None:
        body["playerId"] = player_id
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(parent), json=body)
    assert joined.status_code in (200, 201), joined.text[:200]


async def _peer(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> dict:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(viewer))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["thread"]["peer"]


@pytest.mark.parametrize("report_redesign", ["1", "0"])
async def test_pair_state_follows_only_the_blocks_tables(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, report_redesign: str) -> None:
    monkeypatch.setenv("VAMO_REPORT_V3", report_redesign)
    pair = await _pair(api)
    coach, parent = pair["coach"], pair["parent"]
    coach_headers, parent_headers = await on_the_phone(coach), await on_the_phone(parent)
    page = await api.get(f"/v1/coaches/{pair['slug']}/schedule")
    assert page.status_code == 200, page.text[:200]
    assert page.json()["blocked"] == "none"
    person = await api.get(f"/v1/coach/players/{pair['kid']['id']}", headers=coach_headers)
    assert person.json()["blocked"] == "none"
    assert (await api.put(f"/v1/threads/{pair['thread_id']}/block", headers=parent_headers, json={})).status_code == 204
    assert (await api.get(f"/v1/coaches/{pair['slug']}/schedule", headers=parent_headers)).json()["blocked"] == "byMe"
    assert (await api.get(f"/v1/coaches/{pair['slug']}/schedule", headers=coach_headers)).json()["blocked"] == "none"
    assert (await api.get(f"/v1/coach/players/{pair['kid']['id']}", headers=coach_headers)).json()["blocked"] == "byThem"
    assert (await api.request("DELETE", f"/v1/threads/{pair['thread_id']}/block", headers=parent_headers)).status_code == 204
    assert (await api.put(f"/v1/threads/{pair['thread_id']}/block", headers=coach_headers, json={})).status_code == 204
    assert (await api.get(f"/v1/coaches/{pair['slug']}/schedule", headers=parent_headers)).json()["blocked"] == "byThem"
    assert (await api.put(f"/v1/threads/{pair['thread_id']}/block", headers=parent_headers, json={})).status_code == 204
    assert (await api.get(f"/v1/coaches/{pair['slug']}/schedule", headers=parent_headers)).json()["blocked"] == "byMe"


async def test_pair_block_hides_search_and_marks_profile_blocked(api: httpx.AsyncClient) -> None:
    pair = await _pair(api)
    coach, parent = pair["coach"], pair["parent"]
    coach_headers = await on_the_phone(coach)
    assert (await api.patch("/v1/me/account", headers=await on_the_phone(parent), json={"findVisibility": "everyone"})).status_code == 200
    before = await api.post("/v1/people/search", headers=coach_headers, json={"query": "Dave Kim"})
    assert before.status_code == 200, before.text[:200]
    assert any(r["userId"] == parent["userId"] for r in before.json()["results"])
    assert (await api.put(f"/v1/threads/{pair['thread_id']}/block", headers=coach_headers, json={})).status_code == 204
    after = await api.post("/v1/people/search", headers=coach_headers, json={"query": "Dave Kim"})
    assert not any(r["userId"] == parent["userId"] for r in after.json()["results"])
    profile = await api.get(f"/v1/people/{parent['userId']}", headers=coach_headers)
    assert profile.status_code == 200, profile.text[:200]
    assert profile.json()["blocked"] == "byMe"
    assert profile.json()["invite"] is None


async def test_thread_peer_lists_kids_with_invitable_flags(api: httpx.AsyncClient) -> None:
    pair = await _pair(api)
    coach, parent = pair["coach"], pair["parent"]
    code = await _invite_code(api, coach)
    leo = await world.junior(parent, "Leo Kim", 2014)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [leo["id"]])
    await _join(api, parent, code, pair["kid"]["id"])
    await _join(api, parent, code, leo["id"])
    children = (await _peer(api, coach, pair["thread_id"]))["children"]
    assert children == [
        {"id": leo["id"], "name": "Leo Kim", "invitable": True},
        {"id": pair["kid"]["id"], "name": "Noah Kim", "invitable": True},
    ]


async def test_archived_kid_stays_listed_but_not_invitable(api: httpx.AsyncClient) -> None:
    pair = await _pair(api)
    coach, parent = pair["coach"], pair["parent"]
    await _join(api, parent, await _invite_code(api, coach), pair["kid"]["id"])
    await db.db.query("UPDATE clients SET status = 'archived' WHERE player_id = $1", [pair["kid"]["id"]])
    children = (await _peer(api, coach, pair["thread_id"]))["children"]
    assert children == [{"id": pair["kid"]["id"], "name": "Noah Kim", "invitable": False}]


async def test_peer_omits_children_for_non_parents_and_non_coaches(api: httpx.AsyncClient) -> None:
    pair = await _pair(api)
    coach = pair["coach"]
    solo = await world.player("Maya Chen")
    await _join(api, solo, await _invite_code(api, coach))
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"playerId": solo["playerId"]})
    assert started.status_code in (200, 201), started.text[:200]
    assert "children" not in await _peer(api, coach, started.json()["threadId"])
    parent = pair["parent"]
    assert "children" not in await _peer(api, parent, pair["thread_id"])
