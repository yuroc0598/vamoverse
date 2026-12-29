import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _pack(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach("Alex Rivera")
    [slug] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    made = await api.post(
        "/v1/coach/packages",
        headers=keyed(await on_the_phone(teacher)),
        json={"name": "Ten pack", "credits": 10, "priceCents": 8000, "kinds": ["private"], "durationMinutes": 60},
    )
    assert made.status_code == 201, made.text[:200]
    maya = await world.player("Maya Chen")
    return {"coach": teacher, "slug": slug["slug"], "maya": maya, "package": made.json()["id"]}


async def _public(api: httpx.AsyncClient, slug: str, who) -> list:
    headers = {} if who is None else await on_the_phone(who)
    seen = await api.get(f"/v1/coaches/{slug}/packages", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["items"]


async def test_public_blocked_states(api: httpx.AsyncClient) -> None:
    made = await _pack(api)
    assert [p["blocked"] for p in await _public(api, made["slug"], made["maya"])] == ["none"]
    assert [p["blocked"] for p in await _public(api, made["slug"], None)] == ["none"]
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [made["maya"]["userId"], made["coach"]["userId"]])
    assert [p["blocked"] for p in await _public(api, made["slug"], made["maya"])] == ["byMe"]
    assert [p["blocked"] for p in await _public(api, made["slug"], made["coach"])] == ["none"]
    await _db.db.query("DELETE FROM user_blocks")
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [made["coach"]["userId"], made["maya"]["userId"]])
    assert [p["blocked"] for p in await _public(api, made["slug"], made["maya"])] == ["byThem"]


async def _selling_coach(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach("Alex Rivera")
    await api.patch(
        "/v1/coach/pay-methods",
        headers=keyed(await on_the_phone(teacher)),
        json={"venmoHandle": "alex-tennis", "zelleContact": "alex@demo.vamoverse.app", "takesCash": True},
    )
    await _db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_pkg1', charges_enabled = true, payouts_enabled = true WHERE id = $1", [teacher["providerId"]]
    )
    return teacher


async def test_quote_options_and_pay_details(api: httpx.AsyncClient) -> None:
    teacher = await _selling_coach(api)
    made = await api.post(
        "/v1/coach/packages",
        headers=keyed(await on_the_phone(teacher)),
        json={"name": "5 hitting sessions", "credits": 5, "priceCents": 27500, "durationMinutes": 90, "kinds": ["hitting"]},
    )
    assert made.status_code == 201, made.text[:200]
    maya = await world.player("Maya Chen")
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["card"], startDate=world.in_days(2))
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [player["id"]])
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "card"})
    assert booked.status_code == 201, booked.text[:200]
    await _db.db.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [booked.json()["booking"]["id"]])
    quote = await api.get(f"/v1/packages/{made.json()['id']}/quote", headers=await on_the_phone(maya))
    assert quote.status_code == 200, quote.text[:200]
    body = quote.json()
    assert body["package"]["name"] == "5 hitting sessions"
    assert sorted(o["method"] for o in body["payOptions"]) == ["card", "cash", "venmo", "zelle"]
    assert body["suggestedMethod"] == "card"
    assert (body["payHow"]["venmoHandle"], body["payHow"]["zelleContact"]) == ("alex-tennis", "alex@demo.vamoverse.app")


async def test_buy_venmo_cash_records_no_checkout(api: httpx.AsyncClient) -> None:
    teacher = await _selling_coach(api)
    made = await api.post(
        "/v1/coach/packages",
        headers=keyed(await on_the_phone(teacher)),
        json={"name": "5 hitting sessions", "credits": 5, "priceCents": 27500, "durationMinutes": 90, "kinds": ["hitting"]},
    )
    package_id = made.json()["id"]
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    bought = await api.post(f"/v1/packages/{package_id}/purchases", headers=mine, json={"method": "venmo"})
    assert bought.status_code == 201, bought.text[:200]
    assert bought.json()["checkoutUrl"] is None
    assert bought.json()["message"] == "Thanks. Alex is told you sent $275."
    zelle = await api.post(f"/v1/packages/{package_id}/purchases", headers=mine, json={"method": "zelle"})
    assert zelle.json()["message"] == "Thanks. Alex is told you sent $275."
    [row] = await _db.db.query("SELECT status, pay_method AS method FROM package_purchases WHERE id = $1", [bought.json()["purchase"]["id"]])
    assert (row["status"], row["method"]) == ("pending", "venmo")
    cash = await api.post(f"/v1/packages/{package_id}/purchases", headers=mine, json={"method": "cash"})
    assert cash.json()["message"] == "Pay Alex at your next session."
    card = await api.post(f"/v1/packages/{package_id}/purchases", headers=mine, json={"method": "card"})
    assert isinstance(card.json()["checkoutUrl"], str)
