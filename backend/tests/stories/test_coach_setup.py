import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, signup
from tests.stories.people import book, coach, player
from tests.stories.test_find_search import invite_code
from tests.stories.test_me_coach_lists import _camp

WEEK = [
    {"weekday": 1, "startTime": "15:00", "endTime": "19:00"},
    {"weekday": 6, "startTime": "08:00", "endTime": "12:00"},
]


async def unpaid_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict, dict]:
    teacher, headers = await coach(name)
    await unpay(teacher)
    return teacher, headers


async def unpay(teacher: dict) -> None:
    await db.db.query("UPDATE providers SET pay_setup_at = NULL, takes_cash = false WHERE id = $1", [teacher["providerId"]])


async def steps(api: httpx.AsyncClient, headers: dict) -> dict:
    got = await api.get("/v1/coach/setup/steps", headers=headers)
    assert got.status_code == 200, got.text[:300]
    return got.json()


async def test_setup_flow_offer_hours_pay(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await unpaid_coach(api)
    first = await steps(api, headers)
    assert [(s["key"], s["done"], s["required"]) for s in first["steps"]] == [
        ("offer", False, True),
        ("hours", False, True),
        ("pay", False, True),
        ("cancel", True, False),
        ("page", False, False),
    ]
    assert first["openTimes"] is False and first["canTakeBookings"] is False and first["missing"] == ["offer", "hours", "pay"]
    assert first["steps"][3]["text"] == "Free to cancel until 24 hours before."
    rated = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"ratePrivateCents": 9000})
    assert rated.status_code == 200, rated.text[:200]
    assert (await steps(api, headers))["missing"] == ["offer", "hours", "pay"]
    lengthed = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"privateMinutes": 60})
    assert lengthed.json()["privateMinutes"] == 60
    hours = await api.put("/v1/coach/hours", headers=headers, json={"hours": WEEK})
    assert hours.status_code == 200, hours.text[:300]
    assert (await steps(api, headers))["missing"] == ["pay"]
    pay = await api.patch("/v1/coach/pay-methods", headers=headers, json={"takesCash": True})
    assert pay.status_code == 200, pay.text[:200]
    done = await steps(api, headers)
    assert done["openTimes"] is True and done["canTakeBookings"] is True and done["missing"] == []


async def test_setup_hitter_length_and_price(api: httpx.AsyncClient, database: db.Db) -> None:
    sam, headers = await coach("Sam Hit")
    await db.db.query(
        "UPDATE providers SET pay_setup_at = NULL, takes_cash = false, offers_hitting = true, offers_coaching = false WHERE id = $1",
        [sam["providerId"]],
    )
    assert (await steps(api, headers))["steps"][0]["text"] == "Your hitting session length and price."
    rated = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"rateHittingCents": 6000, "hittingMinutes": 60})
    assert rated.status_code == 200, rated.text[:200]
    assert (await steps(api, headers))["steps"][0]["done"] is True


async def test_setup_cash_default_not_counted_card_counts(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await unpaid_coach(api)
    assert (await steps(api, headers))["canTakeBookings"] is False
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [teacher["providerId"]])
    assert (await steps(api, headers))["canTakeBookings"] is True


async def test_no_pay_no_bookings_no_find(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, title="Open clinic", capacity=4, priceCents=3000, methods=["cash"])
    await unpay(teacher)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    maya, maya_headers = await player("Maya Chen")
    refused = await api.post("/v1/bookings", headers=keyed(maya_headers), json={"sessionId": row["id"]})
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["message"] == "Alex isn’t taking bookings yet."
    assert refused.json()["error"]["details"]["reason"] == "coach_not_ready"
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    public = await api.get(f"/v1/coaches/{slug['slug']}/schedule", headers=maya_headers)
    assert public.json()["canTakeBookings"] is False
    assert public.json()["openTimes"] is False
    assert public.json()["sessions"] == [] and public.json()["events"] == []
    found = await api.get("/v1/search", headers=maya_headers)
    assert "Alex Rivera" not in [p["name"] for p in found.json()["people"]]
    pay = await api.patch("/v1/coach/pay-methods", headers=headers, json={"takesCash": True})
    assert pay.status_code == 200, pay.text[:200]
    public = await api.get(f"/v1/coaches/{slug['slug']}/schedule", headers=maya_headers)
    assert public.json()["canTakeBookings"] is True
    assert [s["id"] for s in public.json()["sessions"]] == [row["id"]]
    found = await api.get("/v1/search", headers=maya_headers)
    assert "Alex Rivera" in [p["name"] for p in found.json()["people"]]
    made = await book(api, maya, row["id"])
    assert made["booking"]["status"] == "confirmed"


async def test_no_pay_stops_camp_signups(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, teacher_headers = await coach("Alex Rivera")
    event_id = await _camp(api, teacher_headers, "Camp", 14, publish=True)
    await unpay(teacher)
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=teacher_headers)).json()
    maya, maya_headers = await player("Maya Chen")
    refused = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": detail["options"][0]["id"], "playerId": maya["playerId"], "photoConsent": True},
    )
    assert refused.json()["error"]["details"]["reason"] == "coach_not_ready"


async def test_hours_save_all_at_once_with_gaps(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")
    saved = await api.put("/v1/coach/hours", headers=headers, json={"hours": [WEEK[1], WEEK[0]], "gapMinutes": 15})
    assert saved.status_code == 200, saved.text[:300]
    assert saved.json() == {"timezone": "America/Los_Angeles", "gapMinutes": 15, "hours": [{**h, "courtId": None} for h in WEEK]}
    again = await api.get("/v1/coach/hours", headers=headers)
    assert again.json() == saved.json()
    overlap = await api.put(
        "/v1/coach/hours",
        headers=headers,
        json={"hours": [{"weekday": 1, "startTime": "15:00", "endTime": "17:00"}, {"weekday": 1, "startTime": "16:00", "endTime": "18:00"}]},
    )
    assert overlap.status_code == 400, overlap.text[:200]
    assert overlap.json()["error"]["details"]["reason"] == "hours_overlap"
    backwards = await api.put("/v1/coach/hours", headers=headers, json={"hours": [{"weekday": 2, "startTime": "18:00", "endTime": "17:00"}]})
    assert backwards.json()["error"]["details"]["reason"] == "hours_invalid"
    empty_gap = await api.put("/v1/coach/hours", headers=keyed(headers), json={"hours": [], "gapMinutes": 20})
    assert empty_gap.status_code == 200, empty_gap.text[:200]
    assert empty_gap.json() == {"timezone": "America/Los_Angeles", "gapMinutes": 20, "hours": []}
    _, other_headers = await coach("Other Coach")
    their_court = await api.post("/v1/coach/courts", headers=keyed(other_headers), json={"name": "Their court"})
    foreign = await api.put("/v1/coach/hours", headers=headers, json={"hours": [{**WEEK[0], "courtId": their_court.json()["id"]}]})
    assert foreign.status_code == 404, foreign.text[:200]
    mine = await api.post("/v1/coach/courts", headers=keyed(headers), json={"name": "My court"})
    with_court = await api.put("/v1/coach/hours", headers=headers, json={"hours": [{**WEEK[0], "courtId": mine.json()["id"]}]})
    assert with_court.json()["hours"] == [{**WEEK[0], "courtId": mine.json()["id"]}]
    cleared = await api.put("/v1/coach/hours", headers=headers, json={"hours": []})
    assert cleared.json()["hours"] == []
    replay = await api.put("/v1/coach/hours", headers=headers, json={"hours": [WEEK[0]], "gapMinutes": 30})
    assert replay.status_code == 200, replay.text[:300]
    assert replay.json()["gapMinutes"] == 30
    same = await api.put("/v1/coach/hours", headers=headers, json={"hours": [WEEK[0]], "gapMinutes": 30})
    assert same.status_code == 200, same.text[:300]
    assert same.json() == replay.json()


async def test_time_off_blocks_and_notes(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")
    once = await api.post(
        "/v1/coach/time-off",
        headers=keyed(headers),
        json={"date": "2027-03-03", "startTime": "09:00", "endTime": "10:00", "note": "Dentist"},
    )
    assert once.status_code == 201, once.text[:300]
    assert once.json()["weekly"] is False and once.json()["until"] is None and once.json()["note"] == "Dentist"
    weekly = await api.post(
        "/v1/coach/time-off",
        headers=keyed(headers),
        json={"date": "2027-03-02", "startTime": "12:00", "endTime": "13:00", "weekly": True, "until": "2027-03-16"},
    )
    assert weekly.status_code == 201, weekly.text[:300]
    days = await api.get("/v1/coach/calendar/days", headers=headers, params={"from": "2027-03-01", "to": "2027-03-21"})
    assert days.status_code == 200, days.text[:300]
    blocks = [(d["date"], b["timeText"], b["title"], b["repeatText"], b["hasNote"]) for d in days.json()["days"] for b in d["blocks"]]
    assert blocks == [
        ("2027-03-02", "12:00 – 1:00 PM", "Busy", "Every week", False),
        ("2027-03-03", "9:00 – 10:00 AM", "Busy", None, True),
        ("2027-03-09", "12:00 – 1:00 PM", "Busy", "Every week", False),
        ("2027-03-16", "12:00 – 1:00 PM", "Busy", "Every week", False),
    ]
    assert "Dentist" not in days.text
    notes = await api.get("/v1/coach/time-off", headers=headers)
    assert "Dentist" in [b["note"] for b in notes.json()["items"]]
    assert all(len(d["items"]) == 0 for d in days.json()["days"])
    _, other_headers = await coach("Other Coach")
    other_days = await api.get("/v1/coach/calendar/days", headers=other_headers, params={"from": "2027-03-01", "to": "2027-03-21"})
    assert [b for d in other_days.json()["days"] for b in d["blocks"]] == []
    refused = await api.delete(f"/v1/coach/time-off/{once.json()['id']}", headers=other_headers)
    assert refused.status_code == 404, refused.text[:200]
    removed = await api.delete(f"/v1/coach/time-off/{once.json()['id']}", headers=headers)
    assert removed.status_code == 204, removed.text[:200]
    notes = await api.get("/v1/coach/time-off", headers=headers)
    assert [b["weekly"] for b in notes.json()["items"]] == [True]
    endless = await api.post(
        "/v1/coach/time-off",
        headers=keyed(headers),
        json={"date": "2027-03-02", "startTime": "12:00", "endTime": "13:00", "weekly": True},
    )
    assert endless.status_code == 201, endless.text[:300]
    days = await api.get("/v1/coach/calendar/days", headers=headers, params={"from": "2027-03-01", "to": "2027-03-21"})
    assert days.status_code == 200, days.text[:300]
    assert len([b for d in days.json()["days"] for b in d["blocks"]]) == 6
    bad = await api.post("/v1/coach/time-off", headers=keyed(headers), json={"date": "2027-03-02", "startTime": "13:00", "endTime": "12:00"})
    assert bad.json()["error"]["details"]["reason"] == "time_off_invalid"
    bad = await api.post(
        "/v1/coach/time-off",
        headers=keyed(headers),
        json={"date": "2027-03-02", "startTime": "12:00", "endTime": "13:00", "until": "2027-04-01"},
    )
    assert bad.json()["error"]["details"]["reason"] == "time_off_invalid"


async def test_free_lessons_need_no_pay(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    free = await world.lesson(teacher, title="Free clinic", capacity=4)
    paid = await world.lesson(teacher, title="Paid clinic", capacity=4, priceCents=3000, methods=["cash"])
    await unpay(teacher)
    [free_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [free["offering"]["id"]])
    [paid_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [paid["offering"]["id"]])
    maya, maya_headers = await player("Maya Chen")
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    public = await api.get(f"/v1/coaches/{slug['slug']}/schedule", headers=maya_headers)
    assert public.json()["canTakeBookings"] is False and public.json()["events"] == []
    assert [(s["title"], s["priceCents"]) for s in public.json()["sessions"]] == [("Free clinic", 0)]
    found = await api.get("/v1/search", headers=maya_headers)
    assert free_id["id"] in found.text
    assert paid_id["id"] not in found.text
    refused = await api.post("/v1/bookings", headers=keyed(maya_headers), json={"sessionId": paid_id["id"]})
    assert refused.json()["error"]["details"]["reason"] == "coach_not_ready"
    made = await book(api, maya, free_id["id"])
    assert made["booking"]["status"] == "confirmed" and made["booking"]["priceCents"] == 0
    assert made["checkoutUrl"] is None
    assert (await steps(api, teacher_headers))["canTakeBookings"] is False


async def test_free_invite_accepted_paid_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    maya, maya_headers = await player("Maya Chen")
    joined = await api.post("/v1/me/coaches", headers=keyed(maya_headers), json={"code": await invite_code(api, teacher_headers)})
    assert joined.status_code == 201, joined.text[:300]

    async def invite(title: str, price: int, in_days: int) -> str:
        made = await world.lesson(
            teacher,
            kind="private",
            title=title,
            capacity=1,
            priceCents=price,
            methods=["cash"] if price else [],
            startDate=world.in_days(in_days),
            startTime="10:00",
            durationMinutes=60,
            forPlayerId=maya["playerId"],
        )
        [booking] = await db.db.query(
            "SELECT id FROM bookings WHERE player_id = $1 AND session_id IN (SELECT id FROM sessions WHERE offering_id = $2)",
            [maya["playerId"], made["offering"]["id"]],
        )
        return booking["id"]

    free_id = await invite("Free private", 0, 4)
    paid_id = await invite("Paid private", 6000, 6)
    await unpay(teacher)
    refused = await api.post(f"/v1/bookings/{paid_id}/accept-invite", headers=keyed(maya_headers), json={"method": "cash"})
    assert refused.json()["error"]["details"]["reason"] == "coach_not_ready"
    accepted = await api.post(f"/v1/bookings/{free_id}/accept-invite", headers=keyed(maya_headers), json={})
    assert accepted.json()["confirmed"] == 1
    assert (await steps(api, teacher_headers))["canTakeBookings"] is False


async def test_repeat_booking_all_free_or_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    weekday = world.api_weekday(world.in_days(2))
    free = await world.lesson(
        teacher, title="Free weekly", capacity=4, repeatWeekdays=[weekday], startDate=world.in_days(2), startTime="18:00", endDate=world.in_days(30)
    )
    mixed = await world.lesson(
        teacher,
        title="Mixed weekly",
        capacity=4,
        priceCents=3000,
        methods=["cash"],
        repeatWeekdays=[weekday],
        startDate=world.in_days(2),
        startTime="10:00",
        endDate=world.in_days(30),
    )
    await unpay(teacher)
    maya, maya_headers = await player("Maya Chen")

    async def counts() -> tuple[int, int, int]:
        [row] = await db.db.query(
            "SELECT (SELECT count(*) FROM bookings)::int AS b, (SELECT count(*) FROM payments)::int AS p, (SELECT count(*) FROM orders)::int AS o"
        )
        return (row["b"], row["p"], row["o"])

    [ids] = await db.db.query("SELECT array_agg(id ORDER BY starts_at) AS ids FROM sessions WHERE offering_id = $1", [free["offering"]["id"]])
    assert len(ids["ids"]) > 2
    done = await api.post("/v1/bookings", headers=keyed(maya_headers), json={"sessionId": ids["ids"][0], "repeat": {"untilDate": world.in_days(30)}})
    assert done.status_code == 201, done.text[:300]
    assert len(done.json()["bookings"]) == len(ids["ids"])
    assert all(b["status"] == "confirmed" and b["priceCents"] == 0 for b in done.json()["bookings"])
    assert done.json()["checkoutUrl"] is None
    assert (await counts())[1] == 0
    [mixed_ids] = await db.db.query("SELECT array_agg(id ORDER BY starts_at) AS ids FROM sessions WHERE offering_id = $1", [mixed["offering"]["id"]])
    await db.db.query("UPDATE sessions SET price_cents = 0 WHERE id = $1", [mixed_ids["ids"][0]])
    before = await counts()
    refusal = await api.post("/v1/bookings", headers=keyed(maya_headers), json={"sessionId": mixed_ids["ids"][0], "repeat": {"untilDate": world.in_days(30)}})
    assert refusal.status_code == 409, refusal.text[:300]
    assert refusal.json()["error"]["details"]["reason"] == "coach_not_ready"
    assert await counts() == before
    single = await book(api, maya, mixed_ids["ids"][0])
    assert single["booking"]["status"] == "confirmed" and single["booking"]["priceCents"] == 0


async def test_coach_setup_dismissed_or_booked_is_done(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await coach("Setup Closer")
    shown = await api.get("/v1/coach/setup", headers=headers)
    assert shown.status_code == 200, shown.text[:300]
    assert shown.json() is not None
    dismissed = await api.post("/v1/coach/setup/dismiss", headers=keyed(headers), json={})
    assert dismissed.status_code == 204, dismissed.text[:300]
    gone = await api.get("/v1/coach/setup", headers=headers)
    assert gone.status_code == 200, gone.text[:300]
    assert gone.json() is None
    seller, seller_headers = await coach("Booked Seller")
    group = await world.lesson(seller, title="First sale")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    buyer, _ = await player("First Buyer")
    await world.booked(buyer, session["id"])
    done = await api.get("/v1/coach/setup", headers=seller_headers)
    assert done.status_code == 200, done.text[:300]
    assert done.json() is None


async def test_coaching_profile_create_update_and_refusals(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, headers = await coach("Profile Coach")
    again = await api.put("/v1/me/coaching", headers=headers, json={"offersCoaching": True, "offersHitting": True})
    assert again.status_code == 200, again.text[:300]
    assert again.json()["offersHitting"] is True
    rookie_headers = {"authorization": f"Bearer {await signup(api, fresh_phone(), 'Rookie')}"}
    refused = await api.put("/v1/me/coaching", headers=rookie_headers, json={"offersCoaching": True, "offersHitting": False})
    assert refused.status_code == 403, refused.text[:200]

    olly, olly_headers = await player("Olly Unconfirmed")
    await db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [olly["userId"]])
    refused = await api.put("/v1/me/coaching", headers=olly_headers, json={"offersCoaching": True, "offersHitting": False})
    assert refused.status_code == 403, refused.text[:200]
    _, other_headers = await coach("Other Slugs")
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    taken = await api.patch("/v1/coach/settings", headers=other_headers, json={"slug": slug["slug"]})
    assert taken.status_code == 409, taken.text[:200]


async def test_coach_setup_paid_shows_methods_and_adult_creates_profile(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await coach("Paid Coach")
    paid = await api.patch("/v1/coach/pay-methods", headers=headers, json={"venmoHandle": "paid-coach"})
    assert paid.status_code == 200, paid.text[:300]
    shown = await api.get("/v1/coach/setup", headers=headers)
    assert shown.status_code == 200, shown.text[:300]
    [getting_paid] = [i for i in shown.json()["items"] if i["key"] == "getPaid"]
    assert getting_paid["done"] is True
    assert "Venmo" in getting_paid["text"]
    grown, grown_headers = await player("Grown Coach")
    made = await api.put("/v1/me/coaching", headers=grown_headers, json={"offersCoaching": False, "offersHitting": True})
    assert made.status_code == 200, made.text[:300]
    assert made.json()["offersHitting"] is True
    [row] = await db.db.query("SELECT offers_hitting FROM providers WHERE user_id = $1", [grown["userId"]])
    assert row["offers_hitting"] is True


async def test_hours_with_saved_one_time_changes_cannot_be_removed(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await coach("Skip Coach")
    saved = await api.put("/v1/coach/hours", headers=headers, json={"hours": [{"weekday": 1, "startTime": "15:00", "endTime": "17:00"}]})
    assert saved.status_code == 200, saved.text[:300]
    await db.db.query(
        "INSERT INTO provider_availability_skips (provider_id, weekday, rule_start_time, on_date) VALUES ($1, 1, '15:00', $2)",
        [teacher["providerId"], "2027-03-02"],
    )
    refused = await api.put("/v1/coach/hours", headers=headers, json={"hours": []})
    assert refused.status_code == 409, refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "availability_exceptions_attached"
    await db.db.query("DELETE FROM provider_availability_skips WHERE provider_id = $1", [teacher["providerId"]])
    cleared = await api.put("/v1/coach/hours", headers=headers, json={"hours": []})
    assert cleared.status_code == 200, cleared.text[:300]
