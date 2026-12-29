import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _coach_with_pay(name: str = "Alex Rivera") -> tuple[dict, dict]:
    teacher, coach = await people.coach(name)
    return teacher, coach


async def _hitter(name: str = "Sam Okafor") -> tuple[dict, dict]:
    person = await world.coach(name)
    await _db.db.query(
        "UPDATE providers SET offers_coaching = false, offers_hitting = true, hitting_minutes = 60, "
        "rate_hitting_cents = 5000, safety_status = 'verified', venmo_handle = 'sam-hits' WHERE id = $1",
        [person["providerId"]],
    )
    return person, await on_the_phone(person)


async def _rows(api: httpx.AsyncClient, headers: dict) -> list[dict]:
    me = await api.get("/v1/me", headers=headers)
    assert me.status_code == 200, me.text[:200]
    return next(g["rows"] for g in me.json()["groups"] if g["key"] == "coaching")


async def _offerings(api: httpx.AsyncClient, coach: dict) -> dict:
    listed = await api.get("/v1/coach/offerings", headers=coach, params={"kind": "lessons"})
    assert listed.status_code == 200, listed.text[:200]
    return listed.json()


async def test_coach_and_hitter_get_one_sessions_row(api: httpx.AsyncClient) -> None:
    _, coach = await _coach_with_pay()
    _, hitter = await _hitter()
    await people.pay_methods(api, coach)
    for headers in (coach, hitter):
        rows = await _rows(api, headers)
        assert [r["key"] for r in rows if r["key"] == "sessions"].__len__() == 1
        assert "lessons" not in [r["key"] for r in rows]
        assert "hitting" not in [r["key"] for r in rows]


async def test_fresh_buyer_sees_sessions_once_with_or_without_booking(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach_with_pay()
    maya, mine = await people.player("Maya Chen")
    assert [(r["key"], r["path"]) for r in await _rows(api, mine)] == [
        ("sessions", "/sessions"),
        ("start", "/settings/business?welcome=1"),
    ]
    session = await people.series(teacher, title="Clinic", capacity=4)
    await people.book(api, maya, session)
    assert [(r["key"], r["path"]) for r in await _rows(api, mine)] == [
        ("sessions", "/sessions"),
        ("start", "/settings/business?welcome=1"),
    ]


async def test_sessions_row_never_duplicates_for_dual_roles(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_with_pay()
    await people.pay_methods(api, coach)
    other, sam = await _hitter()
    session = await people.series(other, kind="hitting", title="Hit", capacity=1, priceCents=6000, methods=["venmo"])
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [teacher["userId"]])
    await people.book(api, teacher, session, method="venmo")
    for headers in (coach, sam):
        rows = await _rows(api, headers)
        assert [r["key"] for r in rows].count("sessions") == 1


async def test_income_marks_only_priced_booked_offerings(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_with_pay()
    await people.pay_methods(api, coach)
    priced = (await world.lesson(teacher, title="Priced", capacity=4, priceCents=6000, methods=["venmo"]))["offering"]["id"]
    free = (await world.lesson(teacher, title="Free", capacity=4))["offering"]["id"]
    booked = await world.lesson(teacher, title="Booked", capacity=4, priceCents=6000, methods=["venmo"])
    maya, _ = await people.player("Maya Chen")
    await people.book(api, maya, await people.session_id(booked["offering"]["id"]), method="venmo")
    current = (await _offerings(api, coach))["current"]
    by_id = {i["id"]: i for i in current}
    assert by_id[booked["offering"]["id"]]["hasIncome"] is True
    assert by_id[free]["hasIncome"] is False
    assert by_id[priced]["hasIncome"] is False
    assert all(isinstance(i["hasIncome"], bool) for i in current)


async def test_income_survives_archive_and_clears_on_refund(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_with_pay()
    await people.pay_methods(api, coach)
    booked = await world.lesson(teacher, title="Booked", capacity=4, priceCents=6000, methods=["venmo"])
    maya, _ = await people.player("Maya Chen")
    booking = await people.book(api, maya, await people.session_id(booked["offering"]["id"]), method="venmo")
    await _db.db.query("UPDATE offerings SET status = 'archived' WHERE id = $1", [booked["offering"]["id"]])
    past = (await _offerings(api, coach))["past"]
    assert next(i for i in past if i["id"] == booked["offering"]["id"])["hasIncome"] is True
    await _db.db.query("UPDATE bookings SET payment_status = 'refunded' WHERE id = $1", [booking["booking"]["id"]])
    past = (await _offerings(api, coach))["past"]
    assert next(i for i in past if i["id"] == booked["offering"]["id"])["hasIncome"] is False


async def test_priced_camp_registration_marks_income_without_amounts(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=coach,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Paid Camp",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 24000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=coach, json={})
    assert published.status_code == 200, published.text[:200]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    maya_headers, maya_player = await people.camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=maya_headers,
        json={"entries": [{"playerId": maya_player, "optionId": option["id"]}], "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    current = (await _offerings(api, coach))["current"]
    row = next(i for i in current if i["id"] == event_id)
    assert row["type"] == "event" and row["hasIncome"] is True
    for item in current:
        assert isinstance(item["hasIncome"], bool)
        assert "amountCents" not in item and "owedCents" not in item and "collectedCents" not in item


async def test_offer_and_play_scopes_stay_separate(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_with_pay()
    await people.pay_methods(api, coach)
    session = await people.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"])
    maya, mine = await people.player("Maya Chen")
    await people.book(api, maya, session, method="venmo")
    assert len((await _offerings(api, coach))["current"]) > 0
    assert (await api.get("/v1/bookings", headers=coach, params={"scope": "upcoming"})).json()["items"] == []
    assert len((await api.get("/v1/bookings", headers=mine, params={"scope": "upcoming"})).json()["items"]) == 1
    other, _ = await _hitter()
    hit = await people.series(other, kind="hitting", title="Hitting", capacity=1, priceCents=6000, methods=["venmo"])
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [teacher["userId"]])
    await people.book(api, teacher, hit, method="venmo")
    play = (await api.get("/v1/bookings", headers=coach, params={"scope": "upcoming"})).json()["items"]
    assert len(play) == 1
    own = {i["id"] for i in (await _offerings(api, coach))["current"]}
    assert play[0]["session"]["offeringId"] not in own


async def test_schedule_text_carries_no_amounts(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_with_pay()
    await people.pay_methods(api, coach)
    await world.lesson(teacher, title="Priced", capacity=4, priceCents=6000, methods=["venmo"])
    row = next(i for i in (await _offerings(api, coach))["current"] if i["title"] == "Priced")
    assert row["type"] == "offering"
    assert "$" not in row["whenText"] and "6000" not in row["whenText"]
    assert row["summary"].count("$60") >= 1 and row["priceText"] == "$60" and row["facts"]["priceCents"] == 6000
    assert "whoText" not in row
