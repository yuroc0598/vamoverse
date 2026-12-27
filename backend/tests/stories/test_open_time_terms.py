import asyncio
from uuid import uuid4

import httpx

from app.core import clock, db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone


async def _coach_with_slot(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, cancel_window_hours = 24, late_cancel_fee_pct = 100 WHERE id = $1",
        [coach["providerId"]],
    )
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": f"court-{uuid4().hex}"}, json={"name": "Center"})
    assert saved.status_code == 201, saved.text[:200]
    day = world.in_days(3)
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    starts = time_.zoned_to_utc(day, "09:00", read["timezone"])
    ends = time_.zoned_to_utc(day, "12:00", read["timezone"])
    added = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": f"hours-{uuid4().hex}"},
        json={
            "date": day,
            "startsAt": clock.iso(starts),
            "endsAt": clock.iso(ends),
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": read["revision"],
            "range": {"from": day, "to": day},
        },
    )
    assert added.status_code == 201, added.text[:200]
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]])
    return {"coach": coach, "phone": phone, "slug": slug["slug"], "day": day}


async def _slot(api: httpx.AsyncClient, home: dict, phone: dict[str, str]) -> dict:
    found = await api.get(f"/v1/coaches/{home['slug']}/open-times", headers=phone)
    assert found.status_code == 200, found.text[:200]
    day = next(row for row in found.json()["days"] if row["date"] == home["day"])
    return day["slots"][0]


async def _quote(api: httpx.AsyncClient, phone: dict[str, str], token: str) -> dict:
    quoted = await api.post("/v1/open-times/quote", headers=phone, json={"slotToken": token})
    assert quoted.status_code == 200, quoted.text[:300]
    return quoted.json()


async def _book(api: httpx.AsyncClient, phone: dict[str, str], token: str, extra: dict | None = None) -> httpx.Response:
    return await api.post("/v1/open-times/book", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, **(extra or {})})


async def _terms(provider_id: str, window: int, fee: int) -> None:
    await db.db.query("UPDATE providers SET cancel_window_hours = $1, late_cancel_fee_pct = $2 WHERE id = $3", [window, fee, provider_id])


async def _buy_credit(api: httpx.AsyncClient, home: dict, phone: dict[str, str]) -> None:
    pack = await api.post(
        "/v1/coach/packages",
        headers={**home["phone"], "Idempotency-Key": f"pack-{uuid4().hex}"},
        json={"name": "Three privates", "credits": 3, "priceCents": 12000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers={**phone, "Idempotency-Key": f"buy-{uuid4().hex}"}, json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    [mine] = (await api.get("/v1/package-purchases", headers=phone)).json()["items"]
    paid = await api.post(f"/v1/coach/package-purchases/{mine['id']}/mark-paid", headers={**home["phone"], "Idempotency-Key": f"paid-{uuid4().hex}"}, json={})
    assert paid.is_success, paid.text[:300]


async def _credits(api: httpx.AsyncClient, phone: dict[str, str]) -> int:
    [credit] = (await api.get("/v1/credits", headers=phone)).json()["items"]
    return credit["creditsTotal"] - credit["creditsUsed"]


async def test_fee_change_refuses_with_sentences(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    player = await world.player()
    phone = await on_the_phone(player)
    slot = await _slot(api, home, phone)
    quote = await _quote(api, phone, slot["slotToken"])
    assert quote["termsVersion"].startswith("24.100.9000.60.")
    await _terms(home["coach"]["providerId"], 24, 50)
    tapped = await _book(api, phone, slot["slotToken"], {"termsVersion": quote["termsVersion"]})
    assert tapped.status_code == 409, tapped.text[:300]
    error = tapped.json()["error"]
    assert error["details"]["reason"] == "terms_changed"
    assert error["details"]["was"] == {"windowHours": 24, "feePct": 100, "feeCents": 9000}
    assert error["details"]["now"] == {"windowHours": 24, "feePct": 50, "feeCents": 4500}
    assert error["details"]["lines"] == [
        "Alex changed the cancellation terms: the late fee is now $45 (half), not $90 (the full price).",
        "Nothing was booked or charged.",
    ]
    assert error["details"]["termsVersion"].startswith("24.50.9000.60.")
    assert await db.db.query("SELECT id FROM bookings WHERE booked_by_user_id = $1", [player["userId"]]) == []
    retry = await _book(api, phone, slot["slotToken"], {"termsVersion": error["details"]["termsVersion"]})
    assert retry.status_code == 201, retry.text[:300]


async def test_window_change_refuses(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    phone = await on_the_phone(await world.player())
    slot = await _slot(api, home, phone)
    quote = await _quote(api, phone, slot["slotToken"])
    await _terms(home["coach"]["providerId"], 48, 100)
    tapped = await _book(api, phone, slot["slotToken"], {"termsVersion": quote["termsVersion"]})
    assert tapped.status_code == 409, tapped.text[:300]
    assert tapped.json()["error"]["details"]["lines"][0] == "Alex changed the cancellation terms: free cancelling now ends 48 hours before, not 24."


async def test_same_terms_book(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    phone = await on_the_phone(await world.player())
    slot = await _slot(api, home, phone)
    quote = await _quote(api, phone, slot["slotToken"])
    tapped = await _book(api, phone, slot["slotToken"], {"termsVersion": quote["termsVersion"]})
    assert tapped.status_code == 201, tapped.text[:300]


async def test_two_taps_book_once(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    phone = await on_the_phone(await world.player())
    slot = await _slot(api, home, phone)
    quote = await _quote(api, phone, slot["slotToken"])
    first, second = await asyncio.gather(
        _book(api, phone, slot["slotToken"], {"termsVersion": quote["termsVersion"]}),
        _book(api, phone, slot["slotToken"], {"termsVersion": quote["termsVersion"]}),
    )
    assert {first.status_code, second.status_code} <= {200, 201}, (first.text[:200], second.text[:200])
    assert first.json()["booking"]["id"] == second.json()["booking"]["id"]


async def test_refused_prepaid_stays(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    player = await world.player()
    phone = await on_the_phone(player)
    await _buy_credit(api, home, phone)
    assert await _credits(api, phone) == 3
    slot = await _slot(api, home, phone)
    quote = await _quote(api, phone, slot["slotToken"])
    await _terms(home["coach"]["providerId"], 24, 50)
    tapped = await _book(api, phone, slot["slotToken"], {"termsVersion": quote["termsVersion"], "useCredit": True})
    assert tapped.status_code == 409, tapped.text[:300]
    assert await _credits(api, phone) == 3
    assert await db.db.query("SELECT id FROM payments WHERE status <> 'cancelled'") == []


async def test_no_field_books_as_today(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    phone = await on_the_phone(await world.player())
    slot = await _slot(api, home, phone)
    await _quote(api, phone, slot["slotToken"])
    await _terms(home["coach"]["providerId"], 24, 50)
    tapped = await _book(api, phone, slot["slotToken"])
    assert tapped.status_code == 201, tapped.text[:300]


async def test_unreadable_version_refuses_without_was(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    phone = await on_the_phone(await world.player())
    slot = await _slot(api, home, phone)
    await _quote(api, phone, slot["slotToken"])
    tapped = await _book(api, phone, slot["slotToken"], {"termsVersion": "24.100.9000.60.x.deadbeef"})
    assert tapped.status_code == 409, tapped.text[:300]
    details = tapped.json()["error"]["details"]
    assert details["reason"] == "terms_changed"
    assert details["was"] is None
    assert details["now"] == {"windowHours": 24, "feePct": 100, "feeCents": 9000}
    assert details["lines"] == ["The cancellation terms changed. Check them again.", "Nothing was booked or charged."]
    assert details["termsVersion"].startswith("24.100.9000.60.")


async def test_card_timing_flip_refuses_with_general_line(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_52a' WHERE id = $1", [home["coach"]["providerId"]])
    phone = await on_the_phone(await world.player())
    slot = await _slot(api, home, phone)
    quote = await _quote(api, phone, slot["slotToken"])
    assert ".day_before." in quote["termsVersion"]
    await db.db.query("UPDATE providers SET charges_enabled = false WHERE id = $1", [home["coach"]["providerId"]])
    tapped = await _book(api, phone, slot["slotToken"], {"termsVersion": quote["termsVersion"]})
    assert tapped.status_code == 409, tapped.text[:300]
    details = tapped.json()["error"]["details"]
    assert details["reason"] == "terms_changed"
    assert details["lines"] == ["The cancellation terms changed. Check them again.", "Nothing was booked or charged."]


async def test_blank_version_refuses_without_booking(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    player = await world.player()
    phone = await on_the_phone(player)
    await _buy_credit(api, home, phone)
    slot = await _slot(api, home, phone)
    await _quote(api, phone, slot["slotToken"])
    for blank in ("", " "):
        tapped = await _book(api, phone, slot["slotToken"], {"termsVersion": blank, "useCredit": True})
        assert tapped.status_code == 409, (blank, tapped.text[:300])
        details = tapped.json()["error"]["details"]
        assert details["reason"] == "terms_changed"
        assert details["was"] is None
        assert details["now"] == {"windowHours": 24, "feePct": 100, "feeCents": 9000}
        assert details["lines"] == ["The cancellation terms changed. Check them again.", "Nothing was booked or charged."]
    assert await db.db.query("SELECT id FROM bookings WHERE booked_by_user_id = $1", [player["userId"]]) == []
    assert await db.db.query("SELECT id FROM payments WHERE status <> 'cancelled'") == []
    assert await _credits(api, phone) == 3
    retry = await _book(api, phone, slot["slotToken"], {"termsVersion": details["termsVersion"], "useCredit": True})
    assert retry.status_code == 201, retry.text[:300]


async def test_missing_field_books_as_today(api: httpx.AsyncClient) -> None:
    home = await _coach_with_slot(api)
    phone = await on_the_phone(await world.player())
    slot = await _slot(api, home, phone)
    await _quote(api, phone, slot["slotToken"])
    await _terms(home["coach"]["providerId"], 48, 50)
    tapped = await _book(api, phone, slot["slotToken"])
    assert tapped.status_code == 201, tapped.text[:300]
