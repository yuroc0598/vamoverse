import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _camp(api, coach, methods):
    return await people.make_camp(api, coach, methods)


async def _register(api, event_id, option_id, name):
    return await people.register_junior(api, event_id, option_id, name)


async def test_camp_admit_puts_the_kid_in_over_capacity(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await _camp(api, coach, ["venmo"])
    first = await _register(api, camp["event_id"], camp["option_id"], "Leo Kim")
    assert first["registration"]["status"] == "confirmed", first
    second = await _register(api, camp["event_id"], camp["option_id"], "Mia Patel")
    assert second["registration"]["status"] == "waitlisted", second
    rows = (await api.get(f"/v1/host/events/{camp['event_id']}/registrations", headers=coach)).json()["items"]
    [row] = [r for r in rows if r["registrationId"] == second["registration"]["id"]]
    assert row["actions"]["admit"] is True
    assert "Admit Mia anyway? That makes 2 kids" in row["admitConfirm"]
    assert row["admitConfirm"] == "Whole camp is full (1 of 1). Admit Mia anyway? That makes 2 kids."
    done = await api.post(f"/v1/host/registrations/{second['registration']['id']}/admit", headers=keyed(coach))
    assert done.status_code == 200, done.text[:300]
    offered = (await api.get(f"/v1/registrations/{second['registration']['id']}", headers=second["headers"])).json()["registration"]
    assert offered["status"] == "invited"
    parent_headers = second["headers"]
    claimed = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(parent_headers),
        json={"optionId": camp["option_id"], "playerId": second["player"]["id"], "photoConsent": True, "method": "venmo"},
    )
    assert claimed.status_code in (200, 201), claimed.text[:300]
    assert claimed.json()["registration"]["status"] == "confirmed"
    view = (await api.get(f"/v1/registrations/{second['registration']['id']}", headers=second["headers"])).json()["registration"]
    assert view["status"] == "confirmed"
    notes = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'event.waitlist_offered'", [second["parent"]["userId"]])
    assert len(notes) == 1
    assert notes[0]["title"] == "Coach made room for you in Summer Camp"
    assert notes[0]["body"].startswith("Mia Patel · Whole camp. $270. Sign up by ") and notes[0]["body"].endswith(".")
    [capacity] = await _db.db.query("SELECT capacity FROM events WHERE id = $1", [camp["event_id"]])
    assert capacity["capacity"] == 1
    again = await api.post(f"/v1/host/registrations/{second['registration']['id']}/admit", headers=keyed(coach))
    assert again.status_code == 409, again.text[:300]


async def test_camp_card_admit_offers_the_place(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    await people.connect_card(api, teacher)
    camp = await _camp(api, coach, ["card"])
    await _register(api, camp["event_id"], camp["option_id"], "Leo Kim")
    second = await _register(api, camp["event_id"], camp["option_id"], "Mia Patel")
    assert second["registration"]["status"] == "waitlisted", second
    done = await api.post(f"/v1/host/registrations/{second['registration']['id']}/admit", headers=keyed(coach))
    assert done.status_code == 200, done.text[:300]
    assert done.json()["message"].startswith("Mia has until "), done.json()
    assert done.json()["message"].endswith(" to pay.")
    view = (await api.get(f"/v1/registrations/{second['registration']['id']}", headers=second["headers"])).json()["registration"]
    assert view["status"] == "offered"


async def _register_adult(api: httpx.AsyncClient, event_id: str, option_id: str, name: str) -> dict:
    parent = await world.player(name)
    player = {"id": await people.player_id(parent["userId"])}
    headers = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": player["id"], "photoConsent": True},
    )
    assert made.status_code in (200, 201), made.text[:300]
    return {"headers": headers, "player": player, "registration": made.json()["registration"]}


async def test_camp_admit_over_the_daily_limit_keeps_the_limit(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    d1 = world.in_days(14)
    d2 = world.in_days(15)
    start = d1
    end = world.in_days(16)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Camp",
            "capacity": 1,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [
                {"label": "Day 1", "priceCents": 15000, "dates": [d1]},
                {"label": "Day 2", "priceCents": 15000, "dates": [d2]},
            ],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    [day1, day2] = detail["options"]
    await _register_adult(api, event_id, day1["id"], "Leo Kim")
    await _register_adult(api, event_id, day2["id"], "Ben Ross")
    mia = await _register_adult(api, event_id, day1["id"], "Mia Patel")
    sam = await _register_adult(api, event_id, day2["id"], "Sam Okafor")
    assert (mia["registration"]["status"], sam["registration"]["status"]) == ("waitlisted", "waitlisted")
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    [row] = [r for r in rows if r["registrationId"] == mia["registration"]["id"]]
    assert row["admitConfirm"] == ("Day 1 is full: the daily limit is 1 spot. Admit Mia anyway? That makes 2 on the busiest day.")
    done = await api.post(f"/v1/host/registrations/{mia['registration']['id']}/admit", headers=keyed(coach))
    assert done.status_code == 200, done.text[:300]
    left = (await api.get(f"/v1/registrations/{sam['registration']['id']}", headers=sam["headers"])).json()["registration"]
    assert left["status"] == "waitlisted"
    [capacity] = await _db.db.query("SELECT capacity FROM events WHERE id = $1", [event_id])
    assert capacity["capacity"] == 1


async def test_camp_over_its_limit_shows_full_and_comes_back(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await _camp(api, coach, ["venmo"])
    await _register(api, camp["event_id"], camp["option_id"], "Leo Kim")
    mia = await _register(api, camp["event_id"], camp["option_id"], "Mia Patel")
    ren_parent = await world.player("Ren Ito Parent")
    ren = await world.junior(ren_parent, "Ren Ito", int(world.today()[:4]) - 11)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [ren["id"]])
    ren_reg = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(await on_the_phone(ren_parent)),
        json={"optionId": camp["option_id"], "playerId": ren["id"], "photoConsent": True},
    )
    assert ren_reg.status_code in (200, 201), ren_reg.text[:300]
    assert ren_reg.json()["registration"]["status"] == "waitlisted"
    admit = await api.post(f"/v1/host/registrations/{mia['registration']['id']}/admit", headers=keyed(coach))
    assert admit.status_code == 200, admit.text[:300]
    view = (await api.get(f"/v1/events/{camp['event_id']}", headers=keyed(await on_the_phone(ren_parent)))).json()
    assert view["options"][0]["seatsLeft"] == 0
    assert view["options"][0]["full"] is True
    assert view["options"][0]["seatsText"] == "Full · 1 waiting"
    rows = (await api.get(f"/v1/host/events/{camp['event_id']}/registrations", headers=coach)).json()["items"]
    [leo] = [r for r in rows if r["playerName"] == "Leo Kim"]
    removed = await api.post(f"/v1/host/registrations/{leo['registrationId']}/remove", headers=keyed(coach), json={"refund": "none"})
    assert removed.status_code == 200, removed.text[:300]
    [ren_row] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [ren_reg.json()["registration"]["id"]])
    assert ren_row["status"] == "waitlisted"
    removed_mia = await api.post(f"/v1/host/registrations/{mia['registration']['id']}/remove", headers=keyed(coach), json={"refund": "none"})
    assert removed_mia.status_code == 200, removed_mia.text[:300]
    [ren_now] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [ren_reg.json()["registration"]["id"]])
    assert ren_now["status"] == "invited"
    [capacity] = await _db.db.query("SELECT capacity FROM events WHERE id = $1", [camp["event_id"]])
    assert capacity["capacity"] == 1


async def test_over_limit_camp_stays_editable(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await _camp(api, coach, ["venmo"])
    await _register(api, camp["event_id"], camp["option_id"], "Leo Kim")
    second = await _register(api, camp["event_id"], camp["option_id"], "Mia Patel")
    admit = await api.post(f"/v1/host/registrations/{second['registration']['id']}/admit", headers=keyed(coach))
    assert admit.status_code == 200, admit.text[:300]
    changed = await api.patch(f"/v1/host/events/{camp['event_id']}", headers=keyed(coach), json={"description": "Bring water.", "capacity": 1})
    assert changed.status_code == 200, changed.text[:300]
    [capacity] = await _db.db.query("SELECT capacity FROM events WHERE id = $1", [camp["event_id"]])
    assert capacity["capacity"] == 1
