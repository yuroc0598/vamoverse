import re
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.packages.service import sell
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _pack_world(api: httpx.AsyncClient) -> tuple[dict, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    pack = await api.post(
        "/v1/coach/packages",
        headers=keyed(coach_headers),
        json={"name": "Three privates", "credits": 3, "priceCents": 12000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    return player_headers, pack.json()["id"]


async def test_pack_buy_unoffered_and_duplicate(api: httpx.AsyncClient) -> None:
    player_headers, package_id = await _pack_world(api)
    denied = await api.post(f"/v1/packages/{package_id}/purchases", headers=keyed(player_headers), json={"method": "zelle"})
    assert denied.status_code == 400
    assert denied.json()["error"]["details"]["reason"] == "method_not_accepted"

    [me] = await _db.db.query("SELECT id FROM users WHERE display_name = 'Maya Chen'")
    key = uuid4().hex
    first = await sell.buy_package(_db.db, me["id"], "Maya Chen", package_id, "cash", key)
    again = await sell.buy_package(_db.db, me["id"], "Maya Chen", package_id, "cash", key)
    assert again["purchase"]["id"] == first["purchase"]["id"]
    assert "Already recorded" in again["message"]
