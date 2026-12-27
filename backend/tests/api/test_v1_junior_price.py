from uuid import uuid4

import httpx

from app.core import db
from app.domains.availability.service.open import terms_for
from tests import world
from tests.api.people import on_the_phone

_WEEK = [{"weekday": day, "startTime": "08:00", "endTime": "20:00"} for day in range(7)]


async def _coach(api: httpx.AsyncClient, junior_cents: int | None = 7000) -> tuple[dict, dict[str, str], str, str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    court = (await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})).json()
    await api.patch("/v1/coach/settings", headers=phone, json={"privateMinutes": 60, "ratePrivateCents": 9000})
    week = [{**h, "courtId": court["id"]} for h in _WEEK]
    assert (await api.put("/v1/coach/hours", headers=phone, json={"hours": week, "gapMinutes": 0})).status_code == 200
    await db.db.query("UPDATE providers SET safety_status = 'verified', rate_junior_private_cents = $2 WHERE id = $1", [teacher["providerId"], junior_cents])
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    return teacher, phone, row["slug"], teacher["providerId"]


async def _family(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Noah Kid", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    return parent, await on_the_phone(parent), me["id"], junior["id"]


async def _price_for(api: httpx.AsyncClient, phone: dict[str, str], slug: str, player_id: str | None, slot_index: int = 0) -> tuple[int | None, str]:
    params: dict[str, object] = {"role": "private", "days": 3}
    if player_id is not None:
        params["forPlayerId"] = player_id
    times = (await api.get(f"/v1/coaches/{slug}/open-times", headers=phone, params=params)).json()
    slots = [slot for day in times["days"] for slot in day["slots"]]
    return times["priceCents"], slots[slot_index]["slotToken"]


async def _book(api: httpx.AsyncClient, phone: dict[str, str], token: str, player_id: str) -> httpx.Response:
    return await api.post(
        "/v1/open-times/book",
        headers={**phone, "Idempotency-Key": uuid4().hex},
        json={"slotToken": token, "playerId": player_id, "method": "cash"},
    )


def test_one_function_decides_the_price() -> None:
    terms = {
        "userId": "u",
        "offersCoaching": True,
        "offersHitting": False,
        "privateMinutes": 60,
        "hittingMinutes": None,
        "ratePrivate": 9000,
        "rateJuniorPrivate": 7000,
        "rateHitting": None,
        "safety": "verified",
    }
    assert terms_for(terms, "private", junior=True)["priceCents"] == 7000
    assert terms_for(terms, "private", junior=False)["priceCents"] == 9000
    assert terms_for({**terms, "rateJuniorPrivate": None}, "private", junior=True)["priceCents"] == 9000


async def test_open_times_price_follows_for_player(api: httpx.AsyncClient) -> None:
    _, _, slug, _ = await _coach(api)
    _, phone, me_id, kid_id = await _family(api)
    price, token = await _price_for(api, phone, slug, kid_id)
    assert price == 7000
    assert (await api.post("/v1/open-times/quote", headers=phone, json={"slotToken": token})).json()["priceCents"] == 7000
    price, _ = await _price_for(api, phone, slug, me_id)
    assert price == 9000
    _, _, slug, _ = await _coach(api, None)
    price, _ = await _price_for(api, phone, slug, kid_id)
    assert price == 9000


async def test_no_player_token_cannot_book_a_junior_but_theirs_can(api: httpx.AsyncClient) -> None:
    _, _, slug, _ = await _coach(api)
    _, phone, _, kid_id = await _family(api)
    price, token = await _price_for(api, phone, slug, None)
    assert price == 9000
    refused = await _book(api, phone, token, kid_id)
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "time_unavailable")
    price, token = await _price_for(api, phone, slug, kid_id)
    assert price == 7000
    booked = await _book(api, phone, token, kid_id)
    assert (booked.status_code, booked.json()["booking"]["priceCents"]) == (201, 7000)


async def test_booking_checks_the_shown_price_for_the_player(api: httpx.AsyncClient) -> None:
    _, _, slug, provider_id = await _coach(api)
    _, phone, me_id, kid_id = await _family(api)
    _, kid_token = await _price_for(api, phone, slug, kid_id, 0)
    _, adult_token = await _price_for(api, phone, slug, me_id, 1)
    _, doomed_token = await _price_for(api, phone, slug, kid_id, 2)
    booked = await _book(api, phone, kid_token, kid_id)
    assert (booked.status_code, booked.json()["booking"]["priceCents"]) == (201, 7000)
    booking_id = booked.json()["booking"]["id"]
    await db.db.query("UPDATE providers SET rate_junior_private_cents = 6000 WHERE id = $1", [provider_id])
    kept = (await api.get(f"/v1/bookings/{booking_id}", headers=phone)).json()
    assert kept["booking"]["priceCents"] == 7000
    grown = await _book(api, phone, adult_token, me_id)
    assert (grown.status_code, grown.json()["booking"]["priceCents"]) == (201, 9000)
    stale = await _book(api, phone, adult_token, kid_id)
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "time_unavailable")
    reverse = await _book(api, phone, doomed_token, me_id)
    assert (reverse.status_code, reverse.json()["error"]["details"]["reason"]) == (409, "time_unavailable")
    await db.db.query("UPDATE providers SET rate_junior_private_cents = NULL WHERE id = $1", [provider_id])
    _, fresh_token = await _price_for(api, phone, slug, kid_id, 3)
    gone = await _book(api, phone, doomed_token, kid_id)
    assert gone.status_code == 409
    booked = await _book(api, phone, fresh_token, kid_id)
    assert (booked.status_code, booked.json()["booking"]["priceCents"]) == (201, 9000)


async def test_fixed_price_session_keeps_its_price_for_a_junior(api: httpx.AsyncClient) -> None:
    teacher, _, _, _ = await _coach(api)
    _, phone, _, kid_id = await _family(api)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4500, methods=["cash"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [kid_id], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:200]
    assert made.json()["booking"]["priceCents"] == 4500


async def test_lesson_availability_prices_each_player(api: httpx.AsyncClient) -> None:
    _, _, _, provider_id = await _coach(api)
    parent, phone, me_id, kid_id = await _family(api)
    grown = await world.junior(parent, "Alex Grown", 2015)
    await db.db.query("UPDATE players SET birth_year = $2 WHERE id = $1", [grown["id"], world.current_year() - 18])
    found = (await api.get("/v1/lesson-requests/availability", headers=phone, params={"coachProviderId": provider_id})).json()
    by_id = {p["playerId"]: p["priceCents"] for p in found["players"]}
    assert (by_id[kid_id], by_id[me_id], by_id[grown["id"]]) == (7000, 9000, 9000)


async def test_move_keeps_the_junior_booked_price(api: httpx.AsyncClient) -> None:
    from datetime import date, timedelta

    teacher, _, _, _ = await _coach(api)
    _, phone, _, kid_id = await _family(api)
    day2 = date.today() + timedelta(days=2)
    weekday = day2.weekday()
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=4500,
        methods=["cash"],
        startTime="18:00",
        audience="all",
        startDate=day2.isoformat(),
        repeatWeekdays=[weekday, (weekday + 1) % 7],
        endDate=(date.today() + timedelta(days=9)).isoformat(),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    first_id, second_id = rows[0]["id"], rows[1]["id"]
    made = await api.post(
        "/v1/bookings", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": first_id, "playerIds": [kid_id], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:200]
    booking_id = made.json()["booking"]["id"]
    moved = await api.post(f"/v1/bookings/{booking_id}/move", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": second_id})
    assert moved.status_code == 200, moved.text[:200]
    seen = (await api.get(f"/v1/bookings/{booking_id}", headers=phone)).json()
    assert (seen["booking"]["sessionId"], seen["booking"]["priceCents"]) == (second_id, 4500)


async def test_junior_price_write_and_coach_page_row(api: httpx.AsyncClient) -> None:
    _, phone, slug, _ = await _coach(api, None)
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    before = [p["label"] for p in (await api.get(f"/v1/coaches/{slug}", headers=seeker)).json()["prices"]]
    assert "Junior private" not in before
    saved = await api.patch("/v1/coach/settings", headers=phone, json={"rateJuniorPrivateCents": 7000})
    assert saved.status_code == 200, saved.text[:200]
    assert saved.json()["rateJuniorPrivateCents"] == 7000
    [row] = [p for p in (await api.get(f"/v1/coaches/{slug}", headers=seeker)).json()["prices"] if p["label"] == "Junior private"]
    assert (row["priceText"], row["durationMinutes"]) == ("$70", 60)
    await api.patch("/v1/coach/settings", headers=phone, json={"privateMinutes": 45})
    [row] = [p for p in (await api.get(f"/v1/coaches/{slug}", headers=seeker)).json()["prices"] if p["label"] == "Junior private"]
    assert row["durationMinutes"] == 45
    too_high = await api.patch("/v1/coach/settings", headers=phone, json={"rateJuniorPrivateCents": 100001})
    assert too_high.status_code == 422, too_high.text[:200]
    cleared = await api.patch("/v1/coach/settings", headers=phone, json={"rateJuniorPrivateCents": None})
    assert cleared.status_code == 200 and cleared.json()["rateJuniorPrivateCents"] is None
