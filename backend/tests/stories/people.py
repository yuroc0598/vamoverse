import re
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db as _db
from app.domains.accounts.service.accounts import load_actor
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def coach(name: str = "Alex Rivera") -> tuple[dict, dict]:
    teacher = await world.coach(name)
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def teacher(name: str) -> dict:
    [row] = await _db.db.query("SELECT id FROM users WHERE display_name = $1", [name])
    actor = await load_actor(_db.db, row["id"])
    assert actor is not None
    return actor


async def card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    [row] = await _db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = $1)", [name])
    await _db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [row["id"]])
    return coach_headers


async def pay_methods(api: httpx.AsyncClient, coach_headers: dict, cash: bool = True) -> None:
    body = {"venmoHandle": "alex-tennis", "takesCash": True} if cash else {"venmoHandle": "alex-tennis"}
    patched = await api.patch("/v1/coach/pay-methods", headers=coach_headers, json=body)
    assert patched.status_code == 200, patched.text[:200]


async def player(name: str) -> tuple[dict, dict]:
    person = await world.player(name)
    return person, await on_the_phone(person)


async def camper(api: httpx.AsyncClient, name: str) -> tuple[dict[str, str], str]:
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    players = (await api.get("/v1/players", headers=player_headers)).json()["items"]
    return player_headers, next(p["id"] for p in players if p["guardianUserId"] is None)


async def player_id(user_id: str) -> str:
    [me] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return me["id"]


async def session_id(offering_id: str) -> str:
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return session["id"]


async def session_ids(offering_id: str) -> list[str]:
    return [row["id"] for row in await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering_id])]


async def kids(parent: dict, names: tuple[str, ...] = ("Noah Kim", "Leo Kim"), tier: str = "intermediate") -> list[dict]:
    out = []
    for n, name in enumerate(names):
        junior = await world.junior(parent, name, world.current_year() - 12 + n)
        await _db.db.query("UPDATE players SET tier = $2 WHERE id = $1", [junior["id"], tier])
        out.append(junior)
    return out


async def book(api: httpx.AsyncClient, person: dict, session: str, **body) -> dict:
    made = await api.post("/v1/bookings", headers=await on_the_phone(person), json={"sessionId": session, **body})
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def pay_checkout(api: httpx.AsyncClient, url: str) -> str:
    match = re.search(r"id=(pay_[0-9a-f]+)", url)
    assert match
    payment = match.group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:200]
    return payment


async def shift(session: str, starts_in_hours: float, length_hours: float = 1) -> None:
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() + make_interval(hours => $2), ends_at = now() + make_interval(hours => $2 + $3) WHERE id = $1",
        [session, starts_in_hours, length_hours],
    )


async def started(session: str) -> None:
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [session])


async def soon(session: str) -> None:
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1", [session])


async def series(teacher: dict, **changes) -> str:
    group = await world.lesson(teacher, **changes)
    [row] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    return row["id"]


async def connect_card(api: httpx.AsyncClient, teacher: dict) -> None:
    connected = await api.post("/v1/coach/payouts/connect", headers=await on_the_phone(teacher), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})


async def pay_booking(api: httpx.AsyncClient, booking_id: str, headers: dict) -> None:
    link = await api.post(f"/v1/bookings/{booking_id}/checkout", headers=headers, json={})
    assert link.status_code == 200, link.text[:300]
    await pay_checkout(api, link.json()["checkoutUrl"])


def wall(iso: str, zone: str = "America/Los_Angeles") -> str:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(ZoneInfo(zone)).strftime("%H:%M")


def instant_of(day: str, at: str, zone: str = "America/Los_Angeles") -> str:
    moment = datetime(int(day[0:4]), int(day[5:7]), int(day[8:10]), int(at[0:2]), int(at[3:5]), tzinfo=ZoneInfo(zone))
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")


async def open_coach_availability(
    api: httpx.AsyncClient, zone: str = "America/Los_Angeles", start: str = "09:00", end: str = "13:00", day: str | None = None
) -> tuple[dict, dict, str, str]:
    teacher, headers = await coach("Coach Alex")
    settings = await api.patch("/v1/coach/settings", headers=headers, json={"privateMinutes": 60, "ratePrivateCents": 9000, "timezone": zone})
    assert settings.status_code == 200, settings.text[:200]
    await _db.db.query("UPDATE providers SET gap_minutes = 0 WHERE id = $1", [teacher["providerId"]])
    await pay_methods(api, headers, cash=False)
    await connect_card(api, teacher)
    court = await api.post("/v1/coach/courts", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"name": "Acorn Park"})
    assert court.status_code in (200, 201), court.text[:200]
    day = day or world.in_days(3)
    weekday = world.api_weekday(day)
    hours = await api.put(
        "/v1/coach/hours", headers=headers, json={"hours": [{"weekday": weekday, "startTime": start, "endTime": end, "courtId": court.json()["id"]}]}
    )
    assert hours.status_code == 200, hours.text[:200]
    [found] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    return teacher, headers, found["slug"], day


async def slot(api: httpx.AsyncClient, slug: str, day: str, time: str, viewer: dict | None = None, zone: str = "America/Los_Angeles", **params: object) -> dict:
    times = await api.get(f"/v1/coaches/{slug}/open-times", headers=viewer, params={"role": "private", "days": 1, "from": day, **params})
    assert times.status_code == 200, times.text[:200]
    days = times.json()["days"]
    assert len(days) == 1, days
    return next(entry for entry in days[0]["slots"] if wall(entry["startsAt"], zone) == time)


async def add_once(api: httpx.AsyncClient, coach_headers: dict, date: str, start: str, end: str, zone: str = "America/Los_Angeles") -> None:
    listed = await api.get("/v1/coach/availability", headers=coach_headers, params={"from": date, "to": date})
    assert listed.status_code == 200, listed.text[:200]
    added = await api.post(
        "/v1/coach/availability",
        headers={**coach_headers, "Idempotency-Key": uuid4().hex},
        json={
            "role": "private",
            "date": date,
            "startsAt": instant_of(date, start, zone),
            "endsAt": instant_of(date, end, zone),
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": listed.json()["revision"],
        },
    )
    assert added.status_code == 201, added.text[:300]


async def read_walls(api: httpx.AsyncClient, slug: str, day: str, zone: str = "America/Los_Angeles", viewer: dict | None = None) -> list[str]:
    got = await api.get(f"/v1/coaches/{slug}/open-times", headers=viewer, params={"role": "private", "days": 1, "from": day})
    assert got.status_code == 200, got.text[:200]
    return [wall(entry["startsAt"], zone) for entry in got.json()["days"][0]["slots"]]


async def connected_coach_and_player(coach_name: str = "Alex Rivera", player_name: str = "Maya Chen") -> tuple[dict, dict]:
    teacher = await world.coach(coach_name)
    parent = await world.player(player_name)
    asked = await request_connection(_db.db, parent, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    return teacher, parent


async def make_client(api: httpx.AsyncClient, teacher: dict, parent: dict, **seed_changes) -> None:
    me = await player_id(parent["userId"])
    known = await _db.db.query("SELECT 1 AS y FROM clients WHERE provider_id = $1 AND player_id = $2", [teacher["providerId"], me])
    if known:
        return
    seed = await world.lesson(teacher, kind="group", capacity=40, priceCents=4000, methods=["cash"], audience="adults", **seed_changes)
    await book(api, parent, await session_id(seed["offering"]["id"]), playerIds=[me], method="cash")


async def coach_invites(api: httpx.AsyncClient, teacher: dict, parent: dict, starts_in_hours: float | None = None, **lesson_changes) -> dict:
    await make_client(api, teacher, parent, startDate=world.in_days(6))
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], audience="adults", **lesson_changes)
    session = {"id": await session_id(lesson["offering"]["id"])}
    if starts_in_hours is not None:
        await shift(session["id"], starts_in_hours)
    made = await api.post(
        f"/v1/coach/sessions/{session['id']}/invites",
        headers=await on_the_phone(teacher),
        json={"playerId": await player_id(parent["userId"])},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["status"] == "invited", made.text[:300]
    [booking] = await _db.db.query(
        'SELECT b.id, b.offer_expires_at AS "expiresAt", s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1',
        [made.json()["bookingId"]],
    )
    return {"teacher": teacher, "parent": parent, "lesson": lesson, "session": session, "booking": booking}


async def ended(session: str) -> None:
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session])


async def make_camp(
    api,
    coach_headers: dict,
    methods: list,
    options: list | None = None,
    audience: str = "juniors",
    days: int = 2,
    capacity: int = 1,
    title: str = "Summer Camp",
) -> dict:
    start = (date.fromisoformat(world.today()) + timedelta(days=days)).isoformat()
    end = (date.fromisoformat(world.today()) + timedelta(days=days + 2)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": title,
            "audience": audience,
            "capacity": capacity,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": methods,
            "options": options or [{"label": "Whole camp", "priceCents": 27000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    return {"event_id": event_id, "option_id": detail["options"][0]["id"], "options": detail["options"]}


async def register_junior(api: httpx.AsyncClient, event_id: str, option_id: str, name: str) -> dict:
    parent = await world.player(f"{name} Parent")
    kid = await world.junior(parent, name, int(world.today()[:4]) - 11)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    headers = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True},
    )
    assert made.status_code in (200, 201), made.text[:300]
    return {"headers": headers, "player": kid, "parent": parent, "registration": made.json()["registration"]}


async def register_adult(api: httpx.AsyncClient, event_id: str, option_id: str, name: str) -> dict:
    parent = await world.player(name)
    me = await player_id(parent["userId"])
    headers = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": me, "photoConsent": True},
    )
    assert made.status_code in (200, 201), made.text[:300]
    return {"headers": headers, "player": {"id": me}, "parent": parent, "registration": made.json()["registration"]}
