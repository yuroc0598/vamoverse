import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET offers_hitting = true, safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    phone = await on_the_phone(coach)
    day = world.in_days(3)
    priv = await world.lesson(
        coach, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["cash"], startDate=day, startTime="15:00", durationMinutes=60
    )
    hit = await world.lesson(
        coach, kind="hitting", title="Paid hitting", capacity=1, priceCents=6000, methods=["cash"], startDate=day, startTime="16:00", durationMinutes=60
    )
    grp = await world.lesson(
        coach, kind="group", title="3.5 Doubles Clinic", capacity=8, priceCents=4000, methods=["cash"], startDate=day, startTime="18:00", durationMinutes=60
    )
    booked = await world.lesson(
        coach, kind="private", title="Booked private", capacity=1, priceCents=9000, methods=["cash"], startDate=day, startTime="19:00", durationMinutes=60
    )
    maya = await world.player("Maya Solo")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
    sessions = {}
    for name, lesson in [("priv", priv), ("hit", hit), ("grp", grp), ("booked", booked)]:
        rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
        sessions[name] = rows[0]["id"]
    await world.booked(maya, sessions["booked"], method="cash")
    return {"coach": coach, "phone": phone, "sessions": sessions, "day": day}


async def _listed(api: httpx.AsyncClient, headers: dict) -> list:
    found = await api.get("/v1/calendar", headers=headers, params={"from": world.in_days(0), "to": world.in_days(14)})
    assert found.status_code == 200, found.text[:200]
    return found.json()["items"]


async def test_list_hides_empty_one_on_one(api: httpx.AsyncClient) -> None:
    made = await _world(api)
    by_id = {i["id"]: i for i in await _listed(api, made["phone"])}
    assert f"session:{made['sessions']['priv']}" not in by_id
    assert f"session:{made['sessions']['hit']}" not in by_id
    assert by_id[f"session:{made['sessions']['grp']}"]["who"] == "0 of 8"
    assert by_id[f"session:{made['sessions']['booked']}"]["who"] != "No one booked yet"


async def test_day_week_carry_open_one_on_one(api: httpx.AsyncClient) -> None:
    made = await _world(api)
    day = await api.get("/v1/coach/calendar/days", headers=made["phone"], params={"from": made["day"], "to": made["day"]})
    assert day.status_code == 200
    row = next(i for i in day.json()["days"][0]["items"] if i["id"] == f"session:{made['sessions']['priv']}")
    assert (row["open"], row["state"], row["who"]) == (True, "unbooked", "No one booked yet")
    weeks = await api.get("/v1/coach/calendar/weeks", headers=made["phone"], params={"from": world.in_days(0), "count": 2, "weekStart": 0})
    assert weeks.status_code == 200
    assert any(w["notBooked"] and any(k in w["notBooked"] for k in ("lesson", "hitting", "open time")) for w in weeks.json()["weeks"])


async def test_phone_invite_keeps_private_in_agenda(api: httpx.AsyncClient) -> None:
    made = await _world(api)
    invited = await api.post(
        f"/v1/coach/sessions/{made['sessions']['priv']}/phone-invites",
        headers=made["phone"],
        json={"phone": "+14155550105", "name": "Sam"},
    )
    assert invited.status_code == 201, invited.text[:200]
    by_id = {i["id"]: i for i in await _listed(api, made["phone"])}
    row = by_id.get(f"session:{made['sessions']['priv']}")
    assert row is not None and row["isInvite"] is True
