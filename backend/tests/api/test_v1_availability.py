import re

import httpx

from app.core import clock, db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone


async def _coach_with_hours(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = 60, rate_private_cents = 8000 WHERE id = $1", [coach["providerId"]])
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-center"}, json={"name": "Center"})
    assert saved.status_code == 201, saved.text[:200]
    day = world.in_days(3)
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    starts = time_.zoned_to_utc(day, "09:00", read["timezone"])
    ends = time_.zoned_to_utc(day, "12:00", read["timezone"])
    added = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "hours-once"},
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
    slug = (await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]]))[0]["slug"]
    return {"coach": coach, "slug": slug, "day": day}


async def test_open_times_then_quote(api: httpx.AsyncClient) -> None:
    made = await _coach_with_hours(api)
    phone = await on_the_phone(await world.player())
    found = await api.get(f"/v1/coaches/{made['slug']}/open-times", headers=phone)
    assert found.status_code == 200
    body = found.json()
    assert (body["role"], body["lengthMinutes"], body["priceCents"], body["canBook"]) == (
        "private",
        60,
        8000,
        {"ok": True, "reason": None},
    )
    day = next(row for row in body["days"] if row["date"] == made["day"])
    assert len(day["slots"]) == 3
    slot = day["slots"][0]
    assert (slot["startsAt"], slot["endsAt"], slot["priceCents"], slot["courtId"]) == (
        slot["startsAt"],
        slot["endsAt"],
        8000,
        None,
    )
    assert slot["startsAt"].endswith(":00:00.000Z") and slot["slotToken"]
    quoted = await api.post("/v1/open-times/quote", headers=phone, json={"slotToken": slot["slotToken"]})
    assert quoted.status_code == 200
    assert (quoted.json()["priceCents"], quoted.json()["bookable"]) == (8000, True)
    assert quoted.json()["payOptions"]


async def test_open_times_refusals(api: httpx.AsyncClient) -> None:
    made = await _coach_with_hours(api)
    missing = await api.get("/v1/coaches/ooo-ps-missing/open-times")
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "not_found")
    bad_days = await api.get(f"/v1/coaches/{made['slug']}/open-times", params={"days": 43})
    assert (bad_days.status_code, bad_days.json()["error"]["code"]) == (422, "invalid_input")
    bad_token = await api.post("/v1/open-times/quote", json={"slotToken": "x" * 20})
    assert (bad_token.status_code, bad_token.json()["error"]["code"]) == (409, "conflict")


async def _coach_with_lesson() -> dict:
    coach = await world.coach()
    await world.lesson(coach)
    return coach


async def test_calendar_reads(api: httpx.AsyncClient) -> None:
    coach = await _coach_with_lesson()
    phone = await on_the_phone(coach)
    today = world.in_days(0)
    found = await api.get("/v1/calendar", headers=phone, params={"from": today, "to": world.in_days(7)})
    assert found.status_code == 200
    body = found.json()
    assert len(body["today"]) == 10 and len(body["items"]) > 0
    item = body["items"][0]
    assert (item["title"], item["startsAt"][-1], item["endsAt"][-1]) == ("Clinic", "Z", "Z")
    days = await api.get("/v1/coach/calendar/days", headers=phone, params={"from": today, "to": world.in_days(7)})
    assert days.status_code == 200
    assert len(days.json()["days"]) == 8
    weeks = await api.get("/v1/coach/calendar/weeks", headers=phone, params={"from": today})
    assert weeks.status_code == 200
    assert len(weeks.json()["weeks"]) == 8
    assert weeks.json()["weeks"][0]["title"]
    refused = await api.get("/v1/coach/calendar/days", headers=await on_the_phone(await world.player()), params={"from": today, "to": today})
    assert refused.status_code == 403


async def test_calendar_feeds(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    phone = await on_the_phone(coach)
    made = await api.put("/v1/calendar/feed", headers=phone)
    assert made.status_code == 200
    assert (await api.put("/v1/calendar/feed", headers=phone)).json() == made.json()
    assert made.json()["httpsUrl"].endswith(".ics") and made.json()["createdAt"]
    again = await api.post("/v1/calendar/feed/reset", headers={**phone, "Idempotency-Key": "feed-two-2"})
    assert (again.status_code, again.json()["httpsUrl"] != made.json()["httpsUrl"]) == (200, True)
    states = await api.get("/v1/calendar/feeds", headers=phone)
    assert [(feed["provider"], feed["state"]) for feed in states.json()["feeds"]] == [("google", "disconnected"), ("outlook", "disconnected")]
    connected = await api.put("/v1/calendar/feeds/google", headers=phone)
    assert (connected.status_code, connected.json()["state"]) == (200, "link_ready")
    states = await api.get("/v1/calendar/feeds", headers=phone)
    assert states.json()["feeds"][0]["state"] == "link_ready"
    dropped = await api.delete("/v1/calendar/feeds/google", headers=phone)
    assert (dropped.status_code, dropped.json()) == (200, {"provider": "google", "state": "disconnected"})


async def test_todo(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    phone = await on_the_phone(coach)
    listed = await api.get("/v1/todo", headers=phone)
    assert listed.status_code == 200
    assert (listed.json()["badge"], listed.json()["cards"]) == (0, [])
    thread = await api.get("/v1/todo/thread", headers=phone)
    assert (thread.status_code, thread.json()["count"], thread.json()["open"]) == (200, 0, [])
    missing = await api.get("/v1/todo/items/itm_missing", headers=phone)
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "not_found")
    nobody = await api.get("/v1/todo")
    assert (nobody.status_code, nobody.json()["error"]["code"]) == (401, "unauthorized")


async def _coach_for_writes(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = 60, rate_private_cents = 8000 WHERE id = $1", [coach["providerId"]])
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-writes"}, json={"name": "Center"})
    assert saved.status_code == 201, saved.text[:200]
    return {"coach": coach, "phone": phone}


def _span(day: str, zone: str, start: str, end: str) -> dict:
    return {
        "startsAt": clock.iso(time_.zoned_to_utc(day, start, zone)),
        "endsAt": clock.iso(time_.zoned_to_utc(day, end, zone)),
    }


async def test_what_is_taken_comes_back_in_order_of_time(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = 60 WHERE id = $1", [coach_actor["providerId"]])
    phone = await on_the_phone(coach_actor)
    day = world.in_days(3)
    await world.lesson(coach_actor, startDate=day, startTime="14:00")
    created = await api.post(
        "/v1/host/events",
        headers={**phone, "Idempotency-Key": "occ-camp-1"},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Morning Camp",
            "capacity": 8,
            "schedule": {"startDate": day, "endDate": day, "startTime": "09:00", "endTime": "10:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Morning", "priceCents": 0}],
        },
    )
    assert created.status_code == 201
    event_id = created.json()["event"]["id"]
    await api.post(f"/v1/host/events/{event_id}/publish", headers={**phone, "Idempotency-Key": "occ-pub-1"})
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    occupied = read["days"][0]["occupied"]
    assert len(occupied) == 2
    starts = [span["startsAt"] for span in occupied]
    assert starts == sorted(starts)


async def test_coach_availability_writes(api: httpx.AsyncClient) -> None:
    made = await _coach_for_writes(api)
    phone = made["phone"]
    day = world.in_days(3)
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    zone = read["timezone"]
    added = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-one-1"},
        json={"date": day, **_span(day, zone, "09:00", "12:00"), "recurrence": "once", "court": {"mode": "default"}, "revision": read["revision"]},
    )
    assert added.status_code == 201
    assert added.json()["unchanged"] is False
    ref = added.json()["days"][0]["occurrences"][0]["key"]
    visible = {
        "startsAt": added.json()["days"][0]["occurrences"][0]["fragments"][0]["startsAt"],
        "endsAt": added.json()["days"][0]["occurrences"][0]["fragments"][0]["endsAt"],
    }
    changed = await api.patch(
        f"/v1/coach/availability/{ref}",
        headers=phone,
        json={
            "scope": "once",
            "visible": visible,
            "next": _span(day, zone, "10:00", "12:00"),
            "court": {"mode": "default"},
            "revision": added.json()["revision"],
        },
    )
    assert changed.status_code == 200
    ref2 = changed.json()["days"][0]["occurrences"][0]["key"]
    removed = await api.post(
        f"/v1/coach/availability/{ref2}/remove",
        headers={**phone, "Idempotency-Key": "remove-11"},
        json={"scope": "once", "visible": _span(day, zone, "10:00", "12:00"), "revision": changed.json()["revision"]},
    )
    assert removed.status_code == 200
    blocked = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-111"},
        json={"date": day, **_span(day, zone, "09:00", "10:00"), "recurrence": "once", "revision": removed.json()["revision"]},
    )
    assert (blocked.status_code, blocked.json()["days"][0]["busy"][0]["label"]) == (201, "Busy")
    gap = await api.put("/v1/coach/lesson-gap", headers=phone, json={"gapMinutes": 15, "revision": blocked.json()["revision"]})
    assert (gap.status_code, gap.json()["gapMinutes"]) == (200, 15)
    stale = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-two-2"},
        json={"date": day, **_span(day, zone, "09:00", "12:00"), "recurrence": "once", "court": {"mode": "default"}, "revision": read["revision"]},
    )
    assert (stale.status_code, stale.json()["error"]["code"]) == (409, "conflict")


async def _coach_with_pack() -> dict:
    coach = await world.coach()
    phone = await on_the_phone(coach)
    return {"coach": coach, "phone": phone}


async def test_packages(api: httpx.AsyncClient) -> None:
    made = await _coach_with_pack()
    phone = made["phone"]
    pack = await api.post(
        "/v1/coach/packages",
        headers={**phone, "Idempotency-Key": "pack-one-1"},
        json={"name": "Ten privates", "credits": 10, "priceCents": 80000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201
    assert (pack.json()["credits"], pack.json()["active"]) == (10, True)
    package_id = pack.json()["id"]
    listed = await api.get("/v1/coach/packages", headers=phone)
    assert [pack["name"] for pack in listed.json()["items"]] == ["Ten privates"]
    changed = await api.patch(f"/v1/coach/packages/{package_id}", headers=phone, json={"priceCents": 85000})
    assert (changed.status_code, changed.json()["priceCents"], changed.json()["name"]) == (200, 85000, "Ten privates")
    assert changed.json()["validDays"] is None
    with_days = await api.post(
        "/v1/coach/packages",
        headers={**phone, "Idempotency-Key": "pack-two-22"},
        json={"name": "Dated", "credits": 5, "priceCents": 40000, "durationMinutes": 60, "kinds": ["private"], "validDays": 180, "active": False},
    )
    assert with_days.status_code == 201
    dated_id = with_days.json()["id"]
    kept = await api.patch(f"/v1/coach/packages/{dated_id}", headers=phone, json={"priceCents": 41000})
    assert (kept.json()["validDays"], kept.json()["active"]) == (180, False)
    player = await on_the_phone(await world.player())
    slug = (await db.db.query("SELECT slug FROM providers WHERE id = $1", [made["coach"]["providerId"]]))[0]["slug"]
    public = await api.get(f"/v1/coaches/{slug}/packages")
    assert (public.status_code, public.json()["items"][0]["blocked"]) == (200, "none")
    quote = await api.get(f"/v1/packages/{package_id}/quote", headers=player)
    assert (quote.status_code, quote.json()["package"]["priceCents"]) == (200, 85000)
    assert quote.json()["payOptions"]
    bought = await api.post(f"/v1/packages/{package_id}/purchases", headers={**player, "Idempotency-Key": "buy-one-11"}, json={"method": "cash"})
    assert bought.status_code == 201
    assert bought.json()["purchase"]["id"]
    assert bought.json()["message"].startswith("Pay ")
    mine = await api.get("/v1/package-purchases", headers=player)
    assert len(mine.json()["items"]) == 1
    purchase_id = mine.json()["items"][0]["id"]
    paid = await api.post(f"/v1/coach/package-purchases/{purchase_id}/mark-paid", headers={**phone, "Idempotency-Key": "paid-one-1"})
    assert (paid.status_code, paid.json()["purchase"]["status"]) == (200, "active")
    credits = await api.get("/v1/credits", headers=player)
    assert credits.json()["items"][0]["creditsTotal"] == 10
    sold = await api.get("/v1/coach/credits", headers=phone)
    assert sold.json()["items"][0]["creditsTotal"] == 10
    gone = await api.delete(f"/v1/coach/packages/{package_id}", headers=phone)
    assert gone.status_code == 204
    assert [pack["name"] for pack in (await api.get("/v1/coach/packages", headers=phone)).json()["items"]] == ["Dated"]


async def test_pack_bought_posts_when_paid(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import direct_thread

    made = await _coach_with_pack()
    phone = made["phone"]
    pack = await api.post(
        "/v1/coach/packages",
        headers={**phone, "Idempotency-Key": "pack-103-one"},
        json={"name": "Ten privates", "credits": 10, "priceCents": 80000, "durationMinutes": 60, "kinds": ["private"]},
    )
    package_id = pack.json()["id"]
    buyer = await world.player("Maya Chen")
    player = await on_the_phone(buyer)
    thread_id = await direct_thread(db.db, made["coach"]["providerId"], buyer["userId"])

    async def bodies() -> list[tuple[str, str]]:
        rows = await db.db.query("SELECT audience, body FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread_id])
        return [(r["audience"], r["body"]) for r in rows]

    before = await bodies()
    bought = await api.post(f"/v1/packages/{package_id}/purchases", headers={**player, "Idempotency-Key": "buy-103-cash"}, json={"method": "cash"})
    assert bought.status_code == 201
    new = (await bodies())[len(before) :]
    assert [audience for audience, _ in new] == ["coach", "others"]
    assert new[0][1] == "Maya bought Ten privates and pays $800 in cash."
    assert new[1][1] == "You bought Ten privates and pay $800 in cash."
    paid = await api.post(f"/v1/coach/package-purchases/{bought.json()['purchase']['id']}/mark-paid", headers={**phone, "Idempotency-Key": "paid-103-1"})
    assert paid.status_code == 200
    confirmed = (await bodies())[len(before) + 2 :]
    assert [audience for audience, _ in confirmed] == ["coach", "others"]
    assert confirmed[0][1] == "You got $800 from Maya for Ten privates (10 lessons)."
    assert confirmed[1][1] == "Alex got your $800 for Ten privates (10 lessons)."
    connected = await api.post("/v1/coach/payouts/connect", headers={**phone, "Idempotency-Key": "con-103-1"}, json={"answer": "ok"})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    card_bought = await api.post(f"/v1/packages/{package_id}/purchases", headers={**player, "Idempotency-Key": "buy-103-card"}, json={"method": "card"})
    assert card_bought.status_code == 201
    assert len(await bodies()) == len(before) + 4
    payment = re.search(r"id=(pay_[0-9a-f]+)", card_bought.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:300]
    again = (await bodies())[len(before) + 4 :]
    assert [audience for audience, _ in again] == ["coach", "others"]
    assert again[0][1] == "Maya bought Ten privates."
    assert again[1][1] == "You bought Ten privates."


async def test_package_refusals(api: httpx.AsyncClient) -> None:
    made = await _coach_with_pack()
    phone = made["phone"]
    bad = await api.post(
        "/v1/coach/packages", headers={**phone, "Idempotency-Key": "pack-bad-11"}, json={"name": "Bad", "credits": 0, "priceCents": 80000, "kinds": ["private"]}
    )
    assert (bad.status_code, bad.json()["error"]["code"]) == (422, "invalid_input")
    nodupes = await api.post(
        "/v1/coach/packages",
        headers={**phone, "Idempotency-Key": "pack-bad-22"},
        json={"name": "Dupes", "credits": 10, "priceCents": 80000, "durationMinutes": 60, "kinds": ["private", "private"]},
    )
    assert nodupes.status_code == 422
    assert nodupes.json()["error"]["message"] == "Pick each lesson type once."
    missing = await api.get("/v1/packages/pkg_missing/quote", headers=phone)
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "not_found")


async def test_coach_add_menu_has_hitting_for_coaches(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    phone = await on_the_phone(coach)
    nav = await api.get("/v1/coach/nav", headers=phone)
    assert nav.status_code == 200
    add = {entry["key"]: entry["label"] for entry in nav.json()["add"]}
    assert add == {"lesson": "Private lessons", "group": "Group lessons", "hitting": "Paid hitting", "camp": "Camps", "tournament": "Tournaments"}
    offered = await api.post(
        "/v1/coach/offerings",
        headers={**phone, "Idempotency-Key": "hit-by-coach"},
        json={
            "kind": "hitting",
            "title": "Friday Hit",
            "audience": "all",
            "capacity": 1,
            "priceCents": 6000,
            "methods": ["cash"],
            "startDate": world.in_days(2),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.status_code == 201, offered.text[:300]


async def test_coach_nav_and_offerings(api: httpx.AsyncClient) -> None:
    coach = await _coach_with_lesson()
    phone = await on_the_phone(coach)
    nav = await api.get("/v1/coach/nav", headers=phone)
    assert nav.status_code == 200
    assert [tab["key"] for tab in nav.json()["tabs"]][:2] == ["calendar", "lessons"]
    offerings = await api.get("/v1/coach/offerings", headers=phone, params={"kind": "lessons"})
    assert offerings.status_code == 200
    assert len(offerings.json()["current"]) == 1
    overview = await api.get("/v1/coach/offerings-overview", headers=phone, params={"kind": "lessons"})
    assert (overview.status_code, overview.json()["addLabel"]) == (200, "Add a lesson")
