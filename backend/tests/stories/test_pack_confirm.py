import httpx

from app.core import db as _db
from app.domains.packages.service.packages import credit_balance
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people
from tests.stories.conftest import keyed
from tests.stories.test_pack_buy_notice import _pack


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, dict, str]:
    teacher, coach_headers = await people.coach()
    patched = await api.patch(
        "/v1/coach/pay-methods", headers=keyed(coach_headers), json={"venmoHandle": "alex-tennis", "zelleContact": "alex@example.com", "takesCash": True}
    )
    assert patched.status_code == 200, patched.text[:200]
    pack_id = await _pack(api, teacher)
    buyer = await world.player("Maya Chen")
    return teacher, coach_headers, buyer, pack_id


async def _pending(api: httpx.AsyncClient, viewer: dict) -> list[dict]:
    return (await money.read(api, viewer))["pending"]


async def _balance(buyer_id: str, provider_id: str) -> int:

    got = await credit_balance(_db.db, buyer_id, provider_id, {"kind": "group", "durationMinutes": None})
    return got if isinstance(got, int) else (got["left"] if got else 0)


async def test_outside_buy_stays_locked(api: httpx.AsyncClient) -> None:
    teacher, _coach, buyer, pack_id = await _world(api)
    bought = await api.post(f"/v1/packages/{pack_id}/purchases", headers=keyed(await on_the_phone(buyer)), json={"method": "venmo"})
    assert bought.status_code == 201, bought.text[:200]
    pid = bought.json()["purchase"]["id"]
    assert bought.json()["checkoutUrl"] is None
    [row] = await _db.db.query("SELECT status FROM package_purchases WHERE id = $1", [pid])
    assert row["status"] == "pending"
    assert await _balance(buyer["userId"], teacher["providerId"]) == 0
    [mine] = [r for r in await _pending(api, buyer) if r.get("ref") == pid]
    assert (mine["kind"], mine["side"]) == ("purchase", "pay")
    [theirs] = [r for r in await _pending(api, teacher) if r.get("ref") == pid]
    assert (theirs["kind"], theirs["side"]) == ("purchase", "receive")
    assert {a["key"] for a in theirs["actions"]} == {"gotIt", "notReceived"}


async def test_got_it_unlocks_and_clears(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, buyer, pack_id = await _world(api)
    bought = await api.post(f"/v1/packages/{pack_id}/purchases", headers=keyed(await on_the_phone(buyer)), json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:200]
    pid = bought.json()["purchase"]["id"]
    done = await api.post(f"/v1/coach/package-purchases/{pid}/mark-paid", headers=keyed(coach_headers), json={})
    assert done.status_code == 200, done.text[:200]
    assert done.json()["purchase"]["status"] == "active"
    assert await _balance(buyer["userId"], teacher["providerId"]) == 10
    [note] = await money.notes(buyer["userId"], "payment.received")
    assert note["title"] == "Pack confirmed: 10 group sessions"
    assert [r for r in await _pending(api, buyer) if r.get("ref") == pid] == []
    assert [r for r in await _pending(api, teacher) if r.get("ref") == pid] == []


async def test_not_received_cancels_for_good(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, buyer, pack_id = await _world(api)
    bought = await api.post(f"/v1/packages/{pack_id}/purchases", headers=keyed(await on_the_phone(buyer)), json={"method": "zelle"})
    assert bought.status_code == 201, bought.text[:200]
    pid = bought.json()["purchase"]["id"]
    done = await api.post(f"/v1/coach/package-purchases/{pid}/mark-not-received", headers=keyed(coach_headers), json={})
    assert done.status_code == 200, done.text[:200]
    assert done.json()["purchase"]["status"] == "canceled"
    assert await _balance(buyer["userId"], teacher["providerId"]) == 0
    [note] = await money.notes(buyer["userId"], "payment.canceled")
    assert note["title"] == "Pack purchase canceled: 10 group sessions"
    late = await api.post(f"/v1/coach/package-purchases/{pid}/mark-paid", headers=keyed(coach_headers), json={})
    assert late.status_code != 200
    stranger = await api.post(f"/v1/coach/package-purchases/{pid}/mark-paid", headers=keyed(await on_the_phone(buyer)), json={})
    assert stranger.status_code in (401, 403, 404)
