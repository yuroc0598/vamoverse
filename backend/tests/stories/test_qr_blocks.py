from uuid import uuid4

import httpx
import pytest

from app.core import db as _db
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from tests import world
from tests.api.people import on_the_phone, on_this_page, refusal


async def _mine(api: httpx.AsyncClient, headers: dict) -> dict:
    seen = await api.get("/v1/qr", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def _unavailable(api: httpx.AsyncClient, headers: dict, code: str | None) -> None:
    seen = await api.post("/v1/qr/resolve", headers=headers, json={"code": code})
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json() == {"available": False}
    sent = await api.post("/v1/qr/connect", headers=headers, json={"code": code})
    assert sent.status_code in (200, 201), sent.text[:200]
    assert sent.json() == {"available": False}


async def _fresh_actor(api: httpx.AsyncClient, name: str, onboard: bool = True) -> dict:

    made = await ensure_actor(_db.db, {"id": f"usr_{uuid4().hex[:12]}", "email": f"{uuid4().hex[:8]}@example.com", "name": name})
    await _db.db.query("UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1", [made["userId"], world.new_phone()])
    if onboard:
        fresh = await load_actor(_db.db, made["userId"])
        assert fresh is not None
        done = await api.post(
            "/v1/me/onboarding",
            headers=await on_the_phone(fresh),
            json={"displayName": name, "adult": True, "playsTennis": True, "level": {"ntrp": 3.0}},
        )
        assert done.status_code == 200, done.text[:200]
    actor = await load_actor(_db.db, made["userId"])
    assert actor is not None
    return actor


async def test_ineligible_people_cannot_share_or_scan(api: httpx.AsyncClient) -> None:
    owner = await world.player("Adult Sharer")
    viewer = await world.player("Adult Scanner")
    owner_page = await on_this_page(owner)
    code = (await _mine(api, owner_page))["code"]
    underage = await world.player("Young Scanner")
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [underage["userId"]])
    unfinished = await _fresh_actor(api, "Unfinished", onboard=False)
    deleted = await world.player("Deleted Sharer")
    deleted_code = (await _mine(api, await on_this_page(deleted)))["code"]
    await _db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [deleted["userId"]])
    provider = await world.coach("Provider Sharer")
    for ineligible in (underage, unfinished, deleted):
        seen = await api.get("/v1/qr", headers=await on_this_page(ineligible))
        assert seen.status_code == 200, seen.text[:200]
        assert seen.json() == {"eligible": False}
    provider_page = await on_this_page(provider)
    provider_mine = await api.get("/v1/qr", headers=provider_page)
    assert provider_mine.status_code == 200, provider_mine.text[:200]
    assert provider_mine.json()["eligible"] is True
    assert provider_mine.json()["code"].startswith("s1_")
    assert provider_mine.json()["path"] == f"/q/{provider_mine.json()['code']}"
    for bad_code in (deleted_code,):
        await _unavailable(api, await on_this_page(viewer), bad_code)
    for scanner in (underage, unfinished, deleted):
        await _unavailable(api, await on_this_page(scanner), code)
    assert await _db.db.query("SELECT 1 FROM connection_requests") == []


async def test_user_blocks_close_qr_both_ways(api: httpx.AsyncClient) -> None:
    owner = await world.player("Adult Sharer")
    viewer = await world.player("Adult Scanner")
    code = (await _mine(api, await on_this_page(owner)))["code"]
    viewer_page = await on_this_page(viewer)
    assert (await api.post("/v1/qr/resolve", headers=viewer_page, json={"code": code})).json()["state"] == "none"
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [owner["userId"], viewer["userId"]])
    await _unavailable(api, viewer_page, code)
    assert await _db.db.query("SELECT 1 FROM connection_requests") == []
    await _db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1", [owner["userId"]])
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [viewer["userId"], owner["userId"]])
    await _unavailable(api, viewer_page, code)
    assert await _db.db.query("SELECT 1 FROM connection_requests") == []


async def test_provider_blocks_close_qr_but_invites_stay(api: httpx.AsyncClient) -> None:
    owner = await world.player("Adult Sharer")
    provider = await world.coach("Provider Scanner")
    code = (await _mine(api, await on_this_page(owner)))["code"]
    provider_page = await on_this_page(provider)
    assert (await api.post("/v1/qr/resolve", headers=provider_page, json={"code": code})).json()["state"] == "none"
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [provider["providerId"], owner["userId"]])
    await _unavailable(api, provider_page, code)
    invites = await api.get("/v1/coach/invite-page", headers=await on_the_phone(provider))
    assert invites.status_code == 200, invites.text[:200]
    assert "/p/provider-scanner?invite=" in invites.json()["inviteUrl"]
    assert await _db.db.query("SELECT 1 FROM connection_requests") == []


async def test_blocked_accept_stays_pending_with_nothing_written(api: httpx.AsyncClient) -> None:
    recipient = await world.player("Adult Sharer")
    scanner = await world.player("Adult Scanner")
    recipient_phone = await on_the_phone(recipient)
    sent = await api.post("/v1/connection-requests", headers=await on_the_phone(scanner), json={"userId": recipient["userId"]})
    assert sent.status_code == 201, sent.text[:200]
    [request] = (await api.get("/v1/connection-requests", headers=recipient_phone)).json()["incoming"]
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [scanner["userId"], recipient["userId"]])
    denied = await api.post(f"/v1/connection-requests/{request['requestId']}/accept", headers=recipient_phone)
    assert refusal(denied) == (404, "not_found", None)
    [row] = await _db.db.query('SELECT status, decided_at AS "decidedAt" FROM connection_requests WHERE id = $1', [request["requestId"]])
    assert row == {"status": "pending", "decidedAt": None}
    assert await _db.db.query("SELECT 1 FROM connections") == []
    assert await _db.db.query("SELECT 1 FROM conversations") == []


@pytest.mark.parametrize("reverse", [False, True])
async def test_qr_submit_rechecks_blocks(api: httpx.AsyncClient, reverse: bool) -> None:
    owner = await world.player("Adult Sharer")
    viewer = await world.player("Adult Scanner")
    code = (await _mine(api, await on_this_page(owner)))["code"]
    viewer_page = await on_this_page(viewer)
    assert (await api.post("/v1/qr/resolve", headers=viewer_page, json={"code": code})).json()["state"] == "none"
    blocker, blocked = (viewer, owner) if reverse else (owner, viewer)
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [blocker["userId"], blocked["userId"]])
    await _unavailable(api, viewer_page, code)
    assert await _db.db.query("SELECT 1 FROM connection_requests") == []


async def test_provider_blocked_accept_stays_pending(api: httpx.AsyncClient) -> None:
    adult = await world.player("Adult Player")
    provider = await world.coach("Provider Host")
    sent = await api.post("/v1/connection-requests", headers=await on_the_phone(provider), json={"userId": adult["userId"]})
    assert sent.status_code == 201, sent.text[:200]
    [request] = (await api.get("/v1/connection-requests", headers=await on_the_phone(adult))).json()["incoming"]
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [provider["providerId"], adult["userId"]])
    denied = await api.post(f"/v1/connection-requests/{request['requestId']}/accept", headers=await on_the_phone(adult))
    assert refusal(denied) == (404, "not_found", None)
    [row] = await _db.db.query('SELECT status, decided_at AS "decidedAt" FROM connection_requests WHERE id = $1', [request["requestId"]])
    assert row == {"status": "pending", "decidedAt": None}
    assert await _db.db.query("SELECT 1 FROM connections") == []


async def test_qr_shares_the_request_limit_and_bounds_resolve(api: httpx.AsyncClient) -> None:
    owner = await world.player("Adult Sharer")
    viewer = await world.player("Adult Scanner")
    viewer_page = await on_this_page(viewer)
    viewer_phone = await on_the_phone(viewer)
    code = (await _mine(api, await on_this_page(owner)))["code"]
    await _db.db.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 19)", [f"connections.request:{viewer['userId']}"])
    sent = await api.post("/v1/qr/connect", headers=viewer_page, json={"code": code})
    assert sent.status_code in (200, 201), sent.text[:200]
    assert sent.json() == {"state": "sent", "following": True, "connected": False, "userId": owner["userId"]}
    another = await world.player("Findable Adult")
    limited = await api.post("/v1/connection-requests", headers=viewer_phone, json={"userId": another["userId"]})
    assert refusal(limited) == (429, "rate_limited", None)
    assert (await api.post("/v1/qr/connect", headers=viewer_page, json={"code": code})).json() == {
        "state": "sent",
        "following": True,
        "connected": False,
        "userId": owner["userId"],
    }
    await _db.db.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 60)", [f"qr.resolve:{viewer['userId']}"])
    assert refusal(await api.post("/v1/qr/resolve", headers=viewer_page, json={"code": "invalid"})) == (429, "rate_limited", None)
