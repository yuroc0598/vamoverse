import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

ZONE = "America/Los_Angeles"


async def _coach(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET timezone = $2, safety_status = 'verified' WHERE id = $1", [coach["providerId"], ZONE])
    return {"coach": coach, "phone": await on_the_phone(coach)}


async def _book(api: httpx.AsyncClient, person, session: str, method: str = "cash") -> dict:
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [person["userId"]])
    done = await api.post("/v1/bookings", headers=await on_the_phone(person), json={"sessionId": session, "method": method})
    assert done.status_code == 201, done.text[:200]
    return done.json()["booking"]


async def _session_id(offering: str) -> str:
    return (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering]))[0]["id"]


async def _listed(api: httpx.AsyncClient, phone: dict, start: str, end: str) -> dict:
    found = await api.get("/v1/calendar", headers=phone, params={"from": start, "to": end, "timezone": ZONE})
    assert found.status_code == 200, found.text[:200]
    return found.json()


async def test_kind_detail_per_lesson_kind(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    maya = await world.player("Maya Kind")
    ids = {}
    for kind, title, at in [("private", "Solo", "09:00"), ("semi_private", "Duo", "10:00"), ("group", "Clinic", "11:00")]:
        lesson = await world.lesson(
            made["coach"], kind=kind, title=title, capacity=1 if kind == "private" else 4, audience="all", startDate=world.in_days(2), startTime=at
        )
        session = await _session_id(lesson["offering"]["id"])
        await _book(api, maya, session)
        ids[title] = session
    day = (await db.db.query("SELECT to_char(starts_at, 'YYYY-MM-DD') AS d FROM sessions WHERE id = $1", [ids["Solo"]]))[0]["d"]
    rows = {i["title"]: i for i in (await _listed(api, await on_the_phone(maya), world.in_days(1), day))["items"]}
    assert [(rows[t]["kind"], rows[t]["kindDetail"], rows[t]["priceCents"]) for t in ("Solo", "Duo", "Clinic")] == [
        ("lesson", "private", 0),
        ("lesson", "semi_private", 0),
        ("group", "group", 0),
    ]


async def test_photo_belongs_to_named_player(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    maya = await world.player("Maya Face")
    lesson = await world.lesson(made["coach"], kind="group", title="Clinic", capacity=4, audience="all", startDate=world.in_days(2))
    session = await _session_id(lesson["offering"]["id"])
    booking = await _book(api, maya, session)
    await db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_alex' WHERE id = $1", [made["coach"]["userId"]])
    await db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1", [maya["userId"]])
    day = (await db.db.query("SELECT to_char(starts_at, 'YYYY-MM-DD') AS d FROM sessions WHERE id = $1", [session]))[0]["d"]
    body = await _listed(api, await on_the_phone(maya), world.in_days(1), day)
    row = next(i for i in body["items"] if i["id"] == f"booking:{booking['id']}")
    assert row["photoUrl"] == "/api/photos/pho_maya"
    assert "/api/photos/pho_maya" in (row.get("whoPhotos") or [])
    assert (row.get("whoTotal") or 0) >= 1
    me = next((c for c in body["chips"] if c["key"] == "me"), None)
    if me is not None:
        assert me["photoUrl"] == "/api/photos/pho_maya"
    detail = (await api.get(f"/v1/bookings/{booking['id']}", headers=await on_the_phone(maya))).json()
    assert detail["coachPhoto"] == "/api/photos/pho_alex"


async def test_confirmed_invited_once_each_cancelled_omitted(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [made["coach"]["providerId"]])
    day = world.in_days(4)
    base = {"title": "Clinic", "kind": "group", "capacity": 4, "audience": "all", "methods": ["venmo"], "priceCents": 6000, "startDate": day}
    first = await world.lesson(made["coach"], startTime="18:00", **base)
    second = await world.lesson(made["coach"], startTime="19:00", **base)
    s1 = await _session_id(first["offering"]["id"])
    s2 = await _session_id(second["offering"]["id"])
    maya = await world.player("Maya Mix")
    sam = await world.player("Sam Mix")
    kept = await _book(api, maya, s1, method="venmo")
    dropped = await _book(api, sam, s1, method="venmo")
    gone = await api.post(f"/v1/bookings/{dropped['id']}/cancel", headers={**await on_the_phone(sam), "Idempotency-Key": "mix-cancel-01"}, json={})
    assert gone.status_code == 200, gone.text[:200]
    [maya_row] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    await db.db.query(
        """INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents)
           SELECT 'bkg_invited21', s.id, s.offering_id, s.provider_id, $2, $3, $4, 'invited', 'venmo', s.price_cents FROM sessions s WHERE s.id = $1""",
        [s2, maya_row["id"], "Maya Mix", maya["userId"]],
    )
    items = (await _listed(api, await on_the_phone(maya), day, day))["items"]
    slim = {i["id"]: (i["kind"], (i["status"] or {}).get("key"), i["link"]["bookingId"]) for i in items}
    assert sorted(slim) == sorted([f"booking:{kept['id']}", "booking:bkg_invited21"])
    assert slim[f"booking:{kept['id']}"] == ("group", None, kept["id"])
    assert slim["booking:bkg_invited21"] == ("group", "invited", "bkg_invited21")


async def test_same_start_keeps_creation_order(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    day = world.in_days(5)
    first = await world.lesson(
        made["coach"],
        kind="group",
        title="First",
        capacity=8,
        priceCents=0,
        methods=[],
        startDate=day,
        startTime="16:00",
        durationMinutes=90,
        allowOverlap=True,
        holidays="keep",
    )
    second = await world.lesson(
        made["coach"],
        kind="private",
        title="Second",
        capacity=1,
        priceCents=0,
        methods=[],
        startDate=day,
        startTime="16:00",
        durationMinutes=60,
        allowOverlap=True,
        holidays="keep",
    )
    a = await _session_id(first["offering"]["id"])
    b = await _session_id(second["offering"]["id"])
    await db.db.query("UPDATE sessions SET starts_at = starts_at + interval '1 hour' WHERE id = $1", [a])
    await db.db.query("UPDATE sessions SET starts_at = starts_at - interval '1 hour' WHERE id = $1", [a])
    found = await api.get("/v1/coach/calendar/days", headers=made["phone"], params={"from": day, "to": day})
    assert [i["id"] for i in found.json()["days"][0]["items"]] == [f"session:{a}", f"session:{b}"]
