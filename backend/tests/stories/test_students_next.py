from datetime import datetime
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed
from tests.world import junior


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict, dict]:
    teacher, thead = await people.coach(name)
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    return teacher, thead


async def _family(api: httpx.AsyncClient, thead: dict, name: str = "Dave Kim") -> tuple[dict, str]:
    dave, _ = await people.player(name)
    kid = await junior(dave, "Noah Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    return dave, kid["id"]


async def _lesson(teacher: dict, start_in_days: int, start_time: str | None = None, **changes: object) -> str:
    params: dict = {
        "title": "Private lesson",
        "kind": "private",
        "capacity": 1,
        "audience": "all",
        "methods": ["venmo"],
        "priceCents": 9000,
        "startDate": world.in_days(start_in_days),
    }
    if start_time:
        params["startTime"] = start_time
    params.update(changes)
    return await people.series(teacher, **params)


async def _book(api: httpx.AsyncClient, dave: dict, session_id: str, kid: str, method: str = "venmo") -> dict:
    booked = await api.post(
        "/v1/bookings", headers=await on_the_phone(dave), json={"sessionId": session_id, "playerIds": [kid], "method": method}, timeout=120.0
    )
    assert booked.status_code == 201, booked.text[:300]
    return booked.json()["booking"]


async def _starts(database: db.Db, session_id: str) -> float:
    [row] = await database.query("SELECT starts_at AS at FROM sessions WHERE id = $1", [session_id])
    return row["at"].timestamp()


async def _row(api: httpx.AsyncClient, thead: dict, player_id: str) -> dict:
    response = await api.get("/v1/coach/clients?includeArchived=true", headers=thead, timeout=120.0)
    assert response.status_code == 200, response.text[:200]
    return next(c for c in response.json()["items"] if c["playerId"] == player_id)


async def _next(api: httpx.AsyncClient, thead: dict, player_id: str) -> float | None:
    at = (await _row(api, thead, player_id))["nextSessionAt"]
    return datetime_from(at) if at else None


def datetime_from(iso: str) -> float:

    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()


async def test_earliest_confirmed_wins(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    dave, kid = await _family(api, thead)
    later = await _lesson(teacher, 6)
    sooner = await _lesson(teacher, 3, "08:00")
    await _book(api, dave, later, kid)
    assert await _next(api, thead, kid) == await _starts(database, later)
    await _book(api, dave, sooner, kid)
    assert await _next(api, thead, kid) == await _starts(database, sooner)
    row = await _row(api, thead, kid)
    assert (row["upcoming"], row["lastSessionAt"], row["owedCents"], row["status"], row["junior"]) == (2, None, 0, "active", True)
    assert row["upcomingText"]


async def test_null_when_nothing_upcoming(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    dave, kid = await _family(api, thead)
    first = await _lesson(teacher, 4)
    booked = await _book(api, dave, first, kid)
    cancelled = await api.post(
        f"/v1/bookings/{booked['id']}/cancel", headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={}, timeout=120.0
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    assert await _next(api, thead, kid) is None
    past = await _lesson(teacher, 2, "07:00")
    past_booking = await _book(api, dave, past, kid)
    await people.shift(past, -5, 1)
    attended = await api.put(f"/v1/coach/bookings/{past_booking['id']}/attendance", headers=thead, json={"outcome": "attended"}, timeout=120.0)
    assert attended.status_code == 200, attended.text[:300]
    row = await _row(api, thead, kid)
    assert row["nextSessionAt"] is None
    assert row["lastSessionAt"] is not None
    assert row["upcoming"] == 0


async def test_only_confirmed_counts(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    await people.connect_card(api, teacher)
    dave, kid = await _family(api, thead)
    held = await _lesson(teacher, 3, methods=["card"], cardTiming="at_booking", priceCents=9000)
    held_booking = await api.post(
        "/v1/bookings", headers=await on_the_phone(dave), json={"sessionId": held, "playerIds": [kid], "method": "card"}, timeout=120.0
    )
    assert held_booking.status_code == 201, held_booking.text[:300]
    full = await _lesson(teacher, 5, "08:00")
    fill, _ = await people.player("Fill One")
    fill_booked = await api.post("/v1/bookings", headers=await on_the_phone(fill), json={"sessionId": full, "method": "venmo"}, timeout=120.0)
    assert fill_booked.status_code == 201, fill_booked.text[:300]
    waiting = await api.post("/v1/bookings", headers=await on_the_phone(dave), json={"sessionId": full, "playerIds": [kid], "method": "venmo"}, timeout=120.0)
    assert waiting.json()["booking"]["status"] == "waitlisted"
    assert await _next(api, thead, kid) is None
    assert (await _row(api, thead, kid))["upcoming"] == 0
    sure = await _lesson(teacher, 7, "07:00")
    await _book(api, dave, sure, kid)
    assert await _next(api, thead, kid) == await _starts(database, sure)


async def test_cancelled_session_skipped(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    dave, kid = await _family(api, thead)
    session = await _lesson(teacher, 3)
    later = await _lesson(teacher, 8)
    await _book(api, dave, session, kid)
    await _book(api, dave, later, kid)
    cancelled = await api.post(
        f"/v1/coach/sessions/{session}/cancel", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}, timeout=120.0
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    assert await _next(api, thead, kid) == await _starts(database, later)


async def test_provider_sees_own_only(api: httpx.AsyncClient, database: db.Db) -> None:
    alex, ahead = await _coach(api, "Alex Rivera")
    beth, bhead = await _coach(api, "Beth Coach")
    dave, _ = await people.player("Dave Kim")
    kid = await junior(dave, "Noah Kim", 2016)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    with_alex = await _lesson(alex, 9)
    with_beth = await _lesson(beth, 3)
    await _book(api, dave, with_alex, kid["id"])
    await _book(api, dave, with_beth, kid["id"])
    assert await _next(api, ahead, kid["id"]) == await _starts(database, with_alex)
    assert await _next(api, bhead, kid["id"]) == await _starts(database, with_beth)


async def test_hitter_session_counts(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach("Sam Okafor")
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    await db.db.query("UPDATE providers SET offers_hitting = true, offers_coaching = false WHERE id = $1", [teacher["providerId"]])
    maya, _ = await people.player("Maya Chen")
    session_id = await people.series(
        teacher, title="Paid hitting", kind="hitting", capacity=1, audience="all", methods=["venmo"], priceCents=6000, startDate=world.in_days(3)
    )
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session_id, "method": "venmo"}, timeout=120.0)
    assert booked.status_code == 201, booked.text[:300]
    mine = await _row(api, thead, maya["playerId"])
    assert datetime_from(mine["nextSessionAt"]) == await _starts(database, session_id)
    assert mine["upcoming"] == 1


async def _camp(api: httpx.AsyncClient, thead: dict, kind: str, options: list) -> dict:
    start = world.in_days(10)
    created = await api.post(
        "/v1/host/events",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": kind,
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp" if kind == "camp" else "Fremont Open",
            "audience": "juniors" if kind == "camp" else "all",
            "methods": ["venmo"],
            "capacity": 10,
            **({"ageMin": 8, "ageMax": 14} if kind == "camp" else {}),
            "schedule": {"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": options,
        },
        timeout=120.0,
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**thead, "Idempotency-Key": uuid4().hex}, json={}, timeout=120.0)
    assert published.status_code == 200, published.text[:300]
    detail = await api.get(f"/v1/host/events/{event_id}", headers=thead, timeout=120.0)
    return {"event": event_id, "options": detail.json()["options"]}


async def _register(api: httpx.AsyncClient, dave: dict, camp: dict, kid: str, option: str) -> None:
    made = await api.post(
        f"/v1/events/{camp['event']}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option, "playerId": kid, "photoConsent": True, "method": "venmo"},
        timeout=120.0,
    )
    assert made.status_code in (200, 201), made.text[:300]


async def _day_start(database: db.Db, event_id: str, index: int) -> float:
    [row] = await database.query("SELECT starts_at AS at FROM event_days WHERE event_id = $1 ORDER BY date OFFSET $2 LIMIT 1", [event_id, index])
    return row["at"].timestamp()


async def test_only_picked_days_count(api: httpx.AsyncClient, database: db.Db) -> None:
    _, thead = await _coach(api)
    dave, kid = await _family(api, thead)
    camp = await _camp(
        api,
        thead,
        "camp",
        [
            {"label": "Whole camp", "priceCents": 24000},
            {"label": "Last two days", "priceCents": 16000, "dates": [world.in_days(11), world.in_days(12)]},
        ],
    )
    last_two = next(o for o in camp["options"] if o["label"] == "Last two days")
    await _register(api, dave, camp, kid, last_two["id"])
    assert await _next(api, thead, kid) == await _day_start(database, camp["event"], 1)
    assert await _next(api, thead, kid) != await _day_start(database, camp["event"], 0)
    assert (await _row(api, thead, kid))["upcoming"] == 1


async def test_whole_camp_first_day_cancelled_skipped(api: httpx.AsyncClient, database: db.Db) -> None:
    _, thead = await _coach(api)
    dave, kid = await _family(api, thead)
    camp = await _camp(api, thead, "camp", [{"label": "Whole camp", "priceCents": 24000}])
    await _register(api, dave, camp, kid, camp["options"][0]["id"])
    assert await _next(api, thead, kid) == await _day_start(database, camp["event"], 0)
    [first] = await database.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [camp["event"]])
    cancelled = await api.post(
        f"/v1/host/events/{camp['event']}/days/{first['id']}/cancel",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"reasonKey": "weather"},
        timeout=120.0,
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    [day] = await database.query("SELECT status FROM event_days WHERE id = $1", [first["id"]])
    assert day["status"] == "cancelled"
    assert await _next(api, thead, kid) == await _day_start(database, camp["event"], 1)


async def test_sooner_wins_either_way(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    dave, kid = await _family(api, thead)
    camp = await _camp(api, thead, "camp", [{"label": "Whole camp", "priceCents": 24000}])
    await _register(api, dave, camp, kid, camp["options"][0]["id"])
    soon = await _lesson(teacher, 3)
    await _book(api, dave, soon, kid)
    assert await _next(api, thead, kid) == await _starts(database, soon)
    late = await _lesson(teacher, 20, "07:00")
    [old] = await database.query("SELECT id FROM bookings WHERE session_id = $1", [soon])
    gone = await api.post(
        f"/v1/bookings/{old['id']}/cancel", headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={}, timeout=120.0
    )
    assert gone.status_code == 200, gone.text[:300]
    await _book(api, dave, late, kid)
    assert await _next(api, thead, kid) == await _day_start(database, camp["event"], 0)


async def test_tournament_alone_not_lesson(api: httpx.AsyncClient, database: db.Db) -> None:
    _, thead = await _coach(api)
    maya, _ = await people.player("Maya Chen")
    camp = await _camp(
        api,
        thead,
        "match",
        [{"label": "Open singles", "priceCents": 3000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
    )
    await _register(api, maya, camp, maya["playerId"], camp["options"][0]["id"])
    mine = await _row(api, thead, maya["playerId"])
    assert mine["nextSessionAt"] is None
    assert mine["upcoming"] == 1


async def test_held_registration_not_counted(api: httpx.AsyncClient, database: db.Db) -> None:
    _, thead = await _coach(api)
    dave, kid = await _family(api, thead)
    camp = await _camp(api, thead, "camp", [{"label": "Whole camp", "priceCents": 24000}])
    await _register(api, dave, camp, kid, camp["options"][0]["id"])
    await database.query("UPDATE event_registrations SET status = 'held', hold_expires_at = now() + interval '1 hour' WHERE player_id = $1", [kid])
    assert await _next(api, thead, kid) is None
