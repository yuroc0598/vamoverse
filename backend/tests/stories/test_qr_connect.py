import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, on_this_page


async def _mine(api: httpx.AsyncClient, headers: dict) -> dict:
    seen = await api.get("/v1/qr", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def _resolve(api: httpx.AsyncClient, headers: dict, code: str | None) -> dict:
    seen = await api.post("/v1/qr/resolve", headers=headers, json={"code": code})
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def _connect(api: httpx.AsyncClient, headers: dict, code: str | None) -> dict:
    seen = await api.post("/v1/qr/connect", headers=headers, json={"code": code})
    assert seen.status_code in (200, 201), seen.text[:200]
    return seen.json()


async def _requests() -> list:
    return await _db.db.query("SELECT from_user_id AS sender, to_user_id AS recipient, status FROM connection_requests ORDER BY created_at")


async def test_opaque_link_survives_reopening_and_resolves_without_writing(api: httpx.AsyncClient) -> None:
    owner = await world.player("Adult Sharer")
    viewer = await world.player("Adult Scanner")
    owner_page = await on_this_page(owner)
    first = await _mine(api, owner_page)
    assert first["eligible"] is True
    assert first["code"].startswith("s1_") and len(first["code"]) > 20
    assert first["path"] == f"/q/{first['code']}"
    assert owner["userId"] not in first["code"] and owner.get("username", "") not in first["code"]
    second = await _mine(api, owner_page)
    assert second["code"] == first["code"]
    viewer_page = await on_this_page(viewer)
    assert await _resolve(api, viewer_page, first["code"]) == {
        "available": True,
        "name": owner["displayName"],
        "photoUrl": None,
        "state": "none",
        "userId": owner["userId"],
        "follow": {"following": False, "followedBy": False, "connected": False},
    }
    assert await _resolve(api, viewer_page, second["code"]) == {
        "available": True,
        "name": owner["displayName"],
        "photoUrl": None,
        "state": "none",
        "userId": owner["userId"],
        "follow": {"following": False, "followedBy": False, "connected": False},
    }
    assert await _requests() == []


async def test_hidden_adult_connects_through_qr_and_by_id(api: httpx.AsyncClient) -> None:
    owner = await world.player("Hidden Adult")
    viewer = await world.player("Adult Scanner")
    owner_page = await on_this_page(owner)
    viewer_page = await on_this_page(viewer)
    viewer_phone = await on_the_phone(viewer)
    changed = await api.patch("/v1/me/account", headers=await on_the_phone(owner), json={"findVisibility": "none"})
    assert changed.status_code == 200, changed.text[:200]
    await _db.db.query("UPDATE users SET avatar_url = 'https://images.example.com/avatar.png' WHERE id = $1", [owner["userId"]])
    code = (await _mine(api, owner_page))["code"]
    direct = await api.post("/v1/connection-requests", headers=viewer_phone, json={"userId": owner["userId"]})
    assert direct.status_code == 201, direct.text[:200]
    assert await _resolve(api, viewer_page, code) == {
        "available": True,
        "name": owner["displayName"],
        "photoUrl": "https://images.example.com/avatar.png",
        "state": "sent",
        "userId": owner["userId"],
        "follow": {"following": True, "followedBy": False, "connected": False},
    }
    assert await _connect(api, viewer_page, code) == {
        "state": "sent",
        "following": True,
        "connected": False,
        "userId": owner["userId"],
    }
    assert await _connect(api, viewer_page, code) == {
        "state": "sent",
        "following": True,
        "connected": False,
        "userId": owner["userId"],
    }
    assert await _requests() == [{"sender": viewer["userId"], "recipient": owner["userId"], "status": "pending"}]
    assert (await _resolve(api, viewer_page, code))["state"] == "sent"
    incoming = (await api.get("/v1/connection-requests", headers=await on_the_phone(owner))).json()
    [request] = incoming["incoming"]
    stranger_accept = await api.post(f"/v1/connection-requests/{request['requestId']}/accept", headers=viewer_phone)
    assert stranger_accept.status_code == 404, stranger_accept.text[:200]
    done = await api.post(f"/v1/connection-requests/{request['requestId']}/accept", headers=await on_the_phone(owner))
    assert done.status_code == 201, done.text[:200]
    assert (await _resolve(api, viewer_page, code))["state"] == "connected"
    assert await _connect(api, viewer_page, code) == {
        "state": "connected",
        "following": True,
        "connected": True,
        "userId": owner["userId"],
    }


async def test_decline_and_expiry_reopen_the_door(api: httpx.AsyncClient) -> None:
    owner = await world.player("Adult Sharer")
    viewer = await world.player("Adult Scanner")
    owner_page = await on_this_page(owner)
    owner_phone = await on_the_phone(owner)
    viewer_page = await on_this_page(viewer)
    viewer_phone = await on_the_phone(viewer)
    code = (await _mine(api, owner_page))["code"]
    asked = await api.post("/v1/connection-requests", headers=viewer_phone, json={"userId": owner["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    assert (await _resolve(api, viewer_page, code))["state"] == "sent"
    incoming = (await api.get("/v1/connection-requests", headers=owner_phone)).json()
    [request] = incoming["incoming"]
    declined = await api.post(f"/v1/connection-requests/{request['requestId']}/decline", headers=owner_phone)
    assert declined.status_code == 204, declined.text[:200]
    reopened = await api.post("/v1/connection-requests", headers=viewer_phone, json={"userId": owner["userId"]})
    assert reopened.status_code == 201, reopened.text[:200]
    assert reopened.json()["requestId"] == request["requestId"]
    assert (await _requests())[0]["status"] == "declined"
    await _db.db.query("UPDATE connection_requests SET created_at = now() - interval '31 days' WHERE id = $1", [request["requestId"]])
    assert (await _resolve(api, viewer_page, code))["state"] == "sent"
    fresh = await api.post("/v1/connection-requests", headers=viewer_phone, json={"userId": owner["userId"]})
    assert fresh.status_code == 201, fresh.text[:200]
    assert fresh.json()["requestId"] != request["requestId"]
    assert [row["status"] for row in await _requests()] == ["declined", "pending"]


async def test_bad_self_and_foreign_codes_stay_neutral(api: httpx.AsyncClient) -> None:
    owner = await world.player("Adult Sharer")
    viewer = await world.player("Adult Scanner")
    owner_page = await on_this_page(owner)
    viewer_page = await on_this_page(viewer)
    code = (await _mine(api, owner_page))["code"]
    tampered = code[:10] + ("B" if code[10] == "A" else "A") + code[11:]
    for bad in (None, {}, 42, code[1:], code + "=", tampered, owner["userId"]):
        assert await _resolve(api, viewer_page, bad) == {"available": False}
        assert await _connect(api, viewer_page, bad) == {"available": False}
    assert await _resolve(api, owner_page, code) == {"available": False}
    assert await _connect(api, owner_page, code) == {"available": False}
    assert await _requests() == []
