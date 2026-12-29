import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def test_skipped_event_day_can_come_back_and_stopped_takes_no_bookings(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    start = world.in_days(9)
    camp = await people.make_camp(api, coach, ["cash"], options=[{"label": "Whole camp", "priceCents": 20000}], audience="adults", days=9)
    camp_id = camp["event_id"]
    made = await world.lesson(
        teacher,
        kind="group",
        title="Clinic",
        capacity=6,
        priceCents=3000,
        methods=["cash"],
        startDate=world.in_days(2),
        startTime="10:00",
        durationMinutes=60,
        repeatWeekdays=[world.api_weekday(world.in_days(9))],
        holidays="keep",
        endDate=world.in_days(20),
        skipEventDays=True,
    )
    offering = made["offering"]["id"]
    view = await api.get(f"/v1/coach/offerings/{offering}", headers=coach)
    assert view.status_code == 200, view.text[:300]
    gap = next(g for g in view.json()["gaps"] if g["date"] == start)
    assert "skipped" in gap["text"] and "Summer Camp" in gap["text"]
    assert gap["addBackLabel"] == "Add it back"
    refused = await api.post(f"/v1/coach/offerings/{offering}/dates", headers=coach, json={"date": start})
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "overlap_event"
    await _db.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [camp_id])
    added = await api.post(f"/v1/coach/offerings/{offering}/dates", headers=coach, json={"date": start})
    assert added.status_code == 200, added.text[:300]
    assert added.json()["message"].startswith("Added ")
    view = await api.get(f"/v1/coach/offerings/{offering}", headers=coach)
    assert all(g["date"] != start for g in view.json()["gaps"])
    maya = await world.player("Maya Chen")
    await people.book(api, maya, added.json()["sessionId"], method="cash")
    stopped = await api.post(f"/v1/coach/offerings/{offering}/stop", headers=coach, json={"cancelBooked": False})
    assert stopped.status_code == 200, stopped.text[:300]
    detail = await api.get(f"/v1/coach/sessions/{added.json()['sessionId']}", headers=coach)
    assert detail.status_code == 200, detail.text[:300]
    assert detail.json()["seatsText"] == "Maya Chen booked · series stopped, no new bookings"
    assert detail.json()["actions"]["editSeries"] is False
    assert detail.json()["actions"]["addEveryWeek"] is False
    assert detail.json()["actions"]["addStudent"] is False
    view = await api.get(f"/v1/coach/offerings/{offering}", headers=coach)
    assert all(g["addBackLabel"] is None for g in view.json()["gaps"])


async def test_removed_empty_dates_say_no_one_was_booked(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    dave = await world.player("Dave Kim")
    [leo] = [k["id"] for k in await people.kids(dave, ("Leo Kim",), "green_ball")]
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(dave), json={"code": code["code"], "playerId": leo})
    assert joined.status_code in (200, 201), joined.text[:300]
    made = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        startDate=world.in_days(3),
        startTime="17:00",
        durationMinutes=60,
        repeatWeekdays=[world.api_weekday(world.in_days(3))],
        holidays="keep",
        endDate=world.in_days(30),
        visibility="invite",
    )
    offering = made["offering"]["id"]
    ids = await people.session_ids(offering)
    for sid in ids[1:3]:
        invited = await api.post(f"/v1/coach/sessions/{sid}/invites", headers=coach, json={"playerId": leo})
        assert invited.status_code == 201, invited.text[:300]
    [second] = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at OFFSET 1 LIMIT 1", [offering]
    )
    declined = await api.post(f"/v1/bookings/{second['id']}/decline-invite", headers=await on_the_phone(dave), json={})
    assert declined.status_code == 200, declined.text[:300]
    cleaned = await api.post(f"/v1/coach/offerings/{offering}/remove-empty-dates", headers=coach, json={})
    assert cleaned.status_code == 200, cleaned.text[:300]
    view = await api.get(f"/v1/coach/offerings/{offering}", headers=coach)
    assert any("removed · no one was booked" in g["text"] for g in view.json()["gaps"])
