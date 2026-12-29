import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, signup
from tests.stories.people import coach, player
from tests.world import printed_qr


async def test_qr_edges(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("QR Edge Coach")
    provider_qr = await api.get("/v1/qr", headers=teacher_headers)
    assert provider_qr.status_code == 200, provider_qr.text[:300]
    assert provider_qr.json()["eligible"] is True
    assert provider_qr.json()["code"].startswith("s1_")
    assert provider_qr.json()["path"] == f"/q/{provider_qr.json()['code']}"
    adult, adult_headers = await player("QR Adult")
    mine = await api.get("/v1/qr", headers=adult_headers)
    assert mine.status_code == 200, mine.text[:300]
    assert mine.json()["eligible"] is True
    code = mine.json()["code"]
    own = await api.post("/v1/qr/resolve", headers=adult_headers, json={"code": code})
    assert own.status_code == 200, own.text[:300]
    assert own.json() == {"available": False}
    rookie_headers = {"authorization": f"Bearer {await signup(api, fresh_phone(), 'Rookie')}"}
    fresh = await api.get("/v1/qr", headers=rookie_headers)
    assert fresh.status_code == 200, fresh.text[:300]
    assert fresh.json() == {"eligible": False}
    blind = await api.post("/v1/qr/resolve", headers=rookie_headers, json={"code": code})
    assert blind.status_code == 200, blind.text[:300]
    assert blind.json() == {"available": False}
    cant = await api.post("/v1/qr/connect", headers=keyed(rookie_headers), json={"code": code})
    assert cant.status_code == 201, cant.text[:300]
    assert cant.json() == {"available": False}
    _, blocked_headers = await player("Blocked Betty")
    bad = await api.post("/v1/qr/resolve", headers=blocked_headers, json={"code": "nope"})
    assert bad.status_code == 200, bad.text[:300]
    assert bad.json() == {"available": False}

    ghost = printed_qr("usr_" + "0" * 32)
    missing = await api.post("/v1/qr/resolve", headers=blocked_headers, json={"code": ghost})
    assert missing.status_code == 200, missing.text[:300]
    assert missing.json() == {"available": False}
    seen = await api.post("/v1/qr/resolve", headers=blocked_headers, json={"code": code})
    assert seen.status_code == 200, seen.text[:300]
    assert seen.json()["available"] is True and seen.json()["state"] == "none"
    asked = await api.post("/v1/connection-requests", headers=keyed(blocked_headers), json={"userId": adult["userId"]})
    assert asked.status_code == 201, asked.text[:300]
    preview = await api.post("/v1/qr/resolve", headers=blocked_headers, json={"code": code})
    assert preview.json()["state"] == "sent"
    [blocked_id] = await db.db.query("SELECT id FROM users WHERE display_name = 'Blocked Betty'")
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [adult["userId"], blocked_id["id"]])
    hidden = await api.post("/v1/qr/resolve", headers=blocked_headers, json={"code": code})
    assert hidden.status_code == 200, hidden.text[:300]
    assert hidden.json() == {"available": False}
