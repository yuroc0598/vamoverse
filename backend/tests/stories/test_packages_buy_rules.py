import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed


async def _pack(api: httpx.AsyncClient, teacher: dict, **over: object) -> str:
    base = {"name": "Group pack", "credits": 4, "priceCents": 8000, "durationMinutes": None, "kinds": ["group"]}
    saved = await api.post("/v1/coach/packages", headers=keyed(await on_the_phone(teacher)), json={**base, **over})
    assert saved.status_code == 201, saved.text[:200]
    return saved.json()["id"]


async def test_legacy_private_pack_sells_and_owner_list_shows_everything(api: httpx.AsyncClient) -> None:
    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach, cash=False)
    legacy = await _pack(api, teacher, kinds=["private"], durationMinutes=60, name="Legacy privates")
    hidden = await _pack(api, teacher, name="Hidden group")
    await api.patch(f"/v1/coach/packages/{hidden}", headers=keyed(await on_the_phone(teacher)), json={"active": False})
    listed = await api.get("/v1/coach/packages", headers=keyed(await on_the_phone(teacher)))
    assert listed.status_code == 200, listed.text[:200]
    assert sorted(p["id"] for p in listed.json()["items"]) == sorted([legacy, hidden])
    buyer = await on_the_phone(await world.player("Maya Buyer"))
    bought = await api.post(f"/v1/packages/{legacy}/purchases", headers=keyed(buyer), json={"method": "venmo"})
    assert bought.status_code == 201, bought.text[:200]
    [row] = await _db.db.query("SELECT status, kinds, duration_minutes AS minutes FROM package_purchases WHERE package_id = $1", [legacy])
    assert (row["status"], list(row["kinds"]), row["minutes"]) == ("pending", ["private"], 60)


async def test_hidden_then_shown_pack_sells_again(api: httpx.AsyncClient) -> None:
    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach, cash=False)
    pid = await _pack(api, teacher, kinds=["hitting"], durationMinutes=60)
    coach = keyed(await on_the_phone(teacher))
    await _db.db.query("UPDATE packages SET active = false WHERE id = $1", [pid])
    buyer = await on_the_phone(await world.player("Maya Buyer"))
    denied = await api.post(f"/v1/packages/{pid}/purchases", headers=keyed(buyer), json={"method": "venmo"})
    assert refusal(denied)[0:2] == (404, "not_found"), denied.text[:200]
    shown = await api.patch(f"/v1/coach/packages/{pid}", headers=coach, json={"active": True})
    assert shown.status_code == 200, shown.text[:200]
    bought = await api.post(f"/v1/packages/{pid}/purchases", headers=keyed(buyer), json={"method": "venmo"})
    assert bought.status_code == 201, bought.text[:200]
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM package_purchases WHERE package_id = $1", [pid])
    assert row["n"] == 1


async def test_missing_pack_is_404_and_buys_nothing(api: httpx.AsyncClient) -> None:
    await people.coach()
    person = await world.player("Maya Buyer")
    denied = await api.post("/v1/packages/pkg_does_not_exist/purchases", headers=keyed(await on_the_phone(person)), json={"method": "venmo"})
    assert refusal(denied)[0:2] == (404, "not_found"), denied.text[:200]
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM package_purchases WHERE owner_user_id = $1", [person["userId"]])
    assert row["n"] == 0


async def test_changed_terms_are_what_is_sold(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    pid = await _pack(api, teacher)
    await _db.db.query("UPDATE packages SET price_cents = 9500, credits = 6 WHERE id = $1", [pid])
    buyer = await on_the_phone(await world.player("Maya Buyer"))
    bought = await api.post(f"/v1/packages/{pid}/purchases", headers=keyed(buyer), json={"method": "card"})
    assert bought.status_code == 201, bought.text[:200]
    [purchase] = await _db.db.query("SELECT credits_total AS credits, kinds FROM package_purchases WHERE package_id = $1", [pid])
    assert (purchase["credits"], list(purchase["kinds"])) == (6, ["group"])
    [payment] = await _db.db.query(
        "SELECT amount_cents AS amount FROM payments WHERE purpose = 'package' AND package_purchase_id = $1", [bought.json()["purchase"]["id"]]
    )
    assert payment["amount"] == 9500


async def test_pack_turned_unusable_is_409_with_no_writes(api: httpx.AsyncClient) -> None:
    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach, cash=False)
    pid = await _pack(api, teacher, kinds=["private"], durationMinutes=60, name="Privates")
    await _db.db.query("UPDATE packages SET duration_minutes = NULL WHERE id = $1", [pid])
    buyer = await on_the_phone(await world.player("Maya Buyer"))
    denied = await api.post(f"/v1/packages/{pid}/purchases", headers=keyed(buyer), json={"method": "venmo"})
    assert refusal(denied)[0:2] == (409, "conflict"), denied.text[:200]
    [purchases] = await _db.db.query("SELECT count(*)::int AS n FROM package_purchases WHERE package_id = $1", [pid])
    [payments] = await _db.db.query("SELECT count(*)::int AS n FROM payments WHERE purpose = 'package'")
    assert (purchases["n"], payments["n"]) == (0, 0)
