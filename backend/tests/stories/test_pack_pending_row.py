import httpx

from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def test_pending_pack_row_carries_lessons_left(api: httpx.AsyncClient) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    pack = await api.post(
        "/v1/coach/packages",
        headers=keyed(coach_headers),
        json={"name": "Three privates", "credits": 3, "priceCents": 12000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    package_id = pack.json()["id"]
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    bought = await api.post(f"/v1/packages/{package_id}/purchases", headers=keyed(player_headers), json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    ledger = await api.get("/v1/money/ledger", headers=player_headers)
    assert ledger.status_code == 200, ledger.text[:300]
    rows = [r for r in ledger.json()["pending"] if r["kind"] == "purchase"]
    assert len(rows) == 1
    assert rows[0]["ref"] == bought.json()["purchase"]["id"]
    assert rows[0]["lessonsLeft"] == 3
    assert rows[0]["useBy"] is None
