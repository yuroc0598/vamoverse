import httpx

from app.core import db as _db
from app.domains.packages.service.packages import credit_balance
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, dict, str]:
    teacher, coach_headers = await people.coach()
    patched = await api.patch("/v1/coach/pay-methods", headers=keyed(coach_headers), json={"venmoHandle": "alex-tennis", "takesCash": True})
    assert patched.status_code == 200, patched.text[:200]
    saved = await api.post(
        "/v1/coach/packages",
        headers=keyed(coach_headers),
        json={"name": "5 hitting sessions", "credits": 5, "priceCents": 27500, "durationMinutes": 90, "kinds": ["hitting"]},
    )
    assert saved.status_code == 201, saved.text[:200]
    buyer = await world.player("Maya Chen")
    return teacher, coach_headers, buyer, saved.json()["id"]


async def test_delete_takes_pack_off_sale_keeps_credits(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, buyer, pack_id = await _world(api)
    bought = await api.post(f"/v1/packages/{pack_id}/purchases", headers=keyed(await on_the_phone(buyer)), json={"method": "venmo"})
    assert bought.status_code == 201, bought.text[:200]
    pid = bought.json()["purchase"]["id"]
    done = await api.post(f"/v1/coach/package-purchases/{pid}/mark-paid", headers=keyed(coach_headers), json={})
    assert done.status_code == 200, done.text[:200]
    deleted = await api.delete(f"/v1/coach/packages/{pack_id}", headers=keyed(coach_headers))
    assert deleted.status_code == 204, deleted.text[:200]
    listed = (await api.get("/v1/coach/packages", headers=keyed(coach_headers))).json()
    assert all(p["id"] != pack_id for p in listed["items"])
    [slug] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    public = (await api.get(f"/v1/coaches/{slug['slug']}/packages")).json()
    assert all(p["id"] != pack_id for p in public["items"])
    assert (await api.get(f"/v1/packages/{pack_id}/quote", headers=keyed(await on_the_phone(buyer)))).status_code == 404
    assert (await api.post(f"/v1/packages/{pack_id}/purchases", headers=keyed(await on_the_phone(buyer)), json={"method": "venmo"})).status_code == 404

    assert await credit_balance(_db.db, buyer["userId"], teacher["providerId"], {"kind": "hitting", "durationMinutes": 90}) == 5
    again = await api.delete(f"/v1/coach/packages/{pack_id}", headers=keyed(coach_headers))
    assert again.status_code == 204, again.text[:200]


async def test_other_coach_and_deleted_edits_refused(api: httpx.AsyncClient) -> None:
    _teacher, coach_headers, _buyer, pack_id = await _world(api)
    other, other_headers = await people.coach("Sam Coach")
    denied = await api.delete(f"/v1/coach/packages/{pack_id}", headers=keyed(other_headers))
    assert denied.status_code == 404, denied.text[:200]
    assert (await api.delete(f"/v1/coach/packages/{pack_id}", headers=keyed(coach_headers))).status_code == 204
    edit = await api.patch(f"/v1/coach/packages/{pack_id}", headers=keyed(coach_headers), json={"name": "5 hitting sessions"})
    assert edit.status_code == 404, edit.text[:200]
    assert other["userId"] != _teacher["userId"]


async def test_quote_names_pay_options(api: httpx.AsyncClient) -> None:
    _teacher, _coach, buyer, pack_id = await _world(api)
    quote = await api.get(f"/v1/packages/{pack_id}/quote", headers=keyed(await on_the_phone(buyer)))
    assert quote.status_code == 200, quote.text[:200]
    body = quote.json()
    assert body["package"]["name"] == "5 hitting sessions"
    assert {o["method"] for o in body["payOptions"]} >= {"venmo", "cash"}
    assert body["payHow"]["venmoHandle"] == "alex-tennis"
