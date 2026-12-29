import re

import httpx

from app.core import db as _db
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed


async def _zelle_ready(api: httpx.AsyncClient, teacher: dict) -> None:
    ready = await api.patch("/v1/coach/pay-methods", headers=keyed(await on_the_phone(teacher)), json={"zelleContact": "alex@example.com"})
    assert ready.status_code == 200, ready.text[:200]


async def test_removing_a_method_in_use_is_refused(api: httpx.AsyncClient) -> None:
    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach, cash=False)
    await world.lesson(teacher, title="Venmo clinic", priceCents=3000, methods=["venmo"], audience="all")
    denied = await api.patch("/v1/coach/pay-methods", headers=keyed(await on_the_phone(teacher)), json={"venmoHandle": None})
    assert refusal(denied)[0:2] == (409, "conflict"), denied.text[:200]
    assert "method_in_use" in denied.text and "Venmo clinic" in denied.text


async def test_quote_shows_each_option_with_its_fee(api: httpx.AsyncClient) -> None:
    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach, cash=False)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(await on_the_phone(teacher)), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await api.patch("/v1/coach/settings", headers=keyed(await on_the_phone(teacher)), json={"privateMinutes": 60, "ratePrivateCents": 10000})
    court = await api.post("/v1/coach/courts", headers=keyed(await on_the_phone(teacher)), json={"name": "Court 1"})
    assert court.status_code == 201, court.text[:200]
    week = [{"weekday": day, "startTime": "08:00", "endTime": "20:00", "courtId": court.json()["id"]} for day in range(7)]
    assert (await api.put("/v1/coach/hours", headers=keyed(await on_the_phone(teacher)), json={"hours": week})).status_code == 200
    await _db.db.query(
        "UPDATE providers SET venmo_handle = 'alex-rivera', zelle_contact = 'alex@zelle', takes_cash = true WHERE id = $1", [teacher["providerId"]]
    )
    [found] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    player = await on_the_phone(await world.player("Pat Parent"))
    times = (await api.get(f"/v1/coaches/{found['slug']}/open-times", headers=player, params={"role": "private", "days": 3})).json()
    slot = next(slot for day in times["days"] for slot in day["slots"])
    quote = await api.post("/v1/open-times/quote", headers=player, json={"slotToken": slot["slotToken"]})
    assert quote.status_code == 200, quote.text[:200]
    options = {o["method"]: o for o in quote.json()["payOptions"]}
    assert options["card"]["processingFeeCents"] == processing_fee_cents(10000)
    assert all(options[m]["processingFeeCents"] == 0 for m in ("venmo", "zelle", "cash"))
    assert next(o["method"] for o in quote.json()["payOptions"]) == "card"


async def test_offered_player_takes_with_the_chosen_method(api: httpx.AsyncClient) -> None:
    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach, cash=False)
    group = await world.lesson(teacher, priceCents=3000, methods=["venmo", "cash"], audience="all", capacity=1)
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Wait")
    first = await world.booked(maya, session["id"], method="cash")
    bea = await world.player("Bea Wait")
    waiting = await world.booked(bea, session["id"], method="venmo")
    assert waiting["booking"]["status"] == "waitlisted"
    assert waiting["booking"]["payMethod"] == "venmo"
    gone = await api.post(f"/v1/bookings/{first['booking']['id']}/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert gone.status_code == 200, gone.text[:200]
    [row] = await _db.db.query("SELECT status, pay_method AS method FROM bookings WHERE id = $1", [waiting["booking"]["id"]])
    assert (row["status"], row["method"]) == ("offered", None)
    bea_phone = keyed(await on_the_phone(bea))
    place = (await api.get(f"/v1/bookings/{waiting['booking']['id']}/wait-place", headers=bea_phone)).json()
    took = await api.post(
        f"/v1/bookings/{waiting['booking']['id']}/take-offer",
        headers={**bea_phone, "Idempotency-Key": "take-offer-1"},
        json={"version": place["version"], "method": "venmo"},
    )
    assert took.status_code == 200, took.text[:200]
    [taken] = await _db.db.query("SELECT status, pay_method AS method FROM bookings WHERE id = $1", [waiting["booking"]["id"]])
    assert (taken["status"], taken["method"]) == ("confirmed", "venmo")


async def test_accepting_an_invite_asks_for_the_method(api: httpx.AsyncClient) -> None:
    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach, cash=False)

    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(await on_the_phone(teacher)), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await _zelle_ready(api, teacher)
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=8000, methods=["card", "zelle"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    person = await world.player("Maya Guest")
    mine = {"id": await people.player_id(person["userId"])}
    await _db.db.query(
        "INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking') ON CONFLICT DO NOTHING",
        [teacher["providerId"], mine["id"]],
    )
    added = await api.post(f"/v1/coach/sessions/{session['id']}/players", headers=keyed(await on_the_phone(teacher)), json={"playerId": mine["id"]})
    assert added.status_code == 201, added.text[:200]
    [booking] = await _db.db.query("SELECT id FROM bookings WHERE session_id = $1", [session["id"]])
    bare = await api.post(f"/v1/bookings/{booking['id']}/accept-invite", headers=keyed(await on_the_phone(person)), json={"allInSeries": False})
    assert refusal(bare)[2] == "method_required", bare.text[:200]
    accepted = await api.post(
        f"/v1/bookings/{booking['id']}/accept-invite", headers=keyed(await on_the_phone(person)), json={"allInSeries": False, "method": "zelle"}
    )
    assert accepted.status_code == 200, accepted.text[:200]
    [row] = await _db.db.query("SELECT status, pay_method AS method FROM bookings WHERE id = $1", [booking["id"]])
    assert (row["status"], row["method"]) == ("confirmed", "zelle")
