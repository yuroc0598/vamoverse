from uuid import uuid4

import httpx

from app.core import db
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _join(api: httpx.AsyncClient, coach_headers: dict, who: dict) -> None:
    page = await api.get("/v1/coach/invite-page", headers=coach_headers, timeout=120.0)
    assert page.status_code == 200, page.text[:200]
    code = page.json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post("/v1/me/coaches", headers={**keyed(await on_the_phone(who)), "Idempotency-Key": uuid4().hex}, json={"code": code}, timeout=120.0)
    assert joined.status_code == 201, joined.text[:300]


async def _kinds(api: httpx.AsyncClient, thead: dict) -> list:
    response = await api.get("/v1/coach/clients", headers=thead, timeout=120.0)
    assert response.status_code == 200, response.text[:200]
    return [[c["playerName"], c["kinds"]] for c in response.json()["items"]]


async def _camp_reg(database: db.Db, provider_id: str, player_id: str, name: str, booked_by: str, status: str) -> str:
    await database.query(
        "INSERT INTO events (id, creator_provider_id, kind, title, timezone)"
        " VALUES ('ev_kinds', $1, 'camp', 'Winter Camp', 'America/Los_Angeles') ON CONFLICT (id) DO NOTHING",
        [provider_id],
    )
    await database.query(
        "INSERT INTO event_options (id, event_id, label, price_cents, day_ids) VALUES ('eo_kinds', 'ev_kinds', 'All', 10000, '{}') ON CONFLICT (id) DO NOTHING"
    )
    [row] = await database.query(
        "INSERT INTO event_registrations"
        " (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents, photo_consent, payment_status)"
        " VALUES ('er_kinds_' || $4, 'ev_kinds', 'eo_kinds', $1, $2, $3, $4, $5, 10000, true, 'due')"
        " ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status RETURNING id",
        [provider_id, player_id, name, booked_by, status],
    )
    return row["id"]


async def _book(api: httpx.AsyncClient, teacher: dict, who: dict, kind: str, title: str, start: str, capacity: int = 2) -> str:
    session_id = await people.series(teacher, kind=kind, title=title, capacity=capacity, priceCents=0, methods=[], audience="all", startTime=start)
    booked = await api.post("/v1/bookings", headers=await on_the_phone(who), json={"sessionId": session_id}, timeout=120.0)
    assert booked.status_code == 201, booked.text[:300]
    return booked.json()["booking"]["id"]


async def test_kinds_per_student(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    await database.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    maya, _ = await people.player("Maya Chen")
    await _join(api, thead, maya)
    await _book(api, teacher, maya, "private", "Solo", "07:00", capacity=1)
    await _book(api, teacher, maya, "group", "Clinic", "18:00")
    await _book(api, teacher, maya, "semi_private", "Duo", "19:00")
    await _book(api, teacher, maya, "hitting", "Hit", "20:00")
    await _camp_reg(database, teacher["providerId"], maya["playerId"], "Maya Chen", maya["userId"], "confirmed")
    assert await _kinds(api, thead) == [["Maya Chen", ["private", "group", "camp", "hitting"]]]


async def test_excludes_dead_rows_empty_for_never_booked(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    await database.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    other, _ = await people.coach("Sam Okafor")
    await people.pay_methods(api, keyed(await on_the_phone(other)))
    await database.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [other["providerId"]])
    maya, _ = await people.player("Maya Chen")
    leo, _ = await people.player("Leo Kim")
    await _join(api, thead, maya)
    await _join(api, thead, leo)
    await _book(api, teacher, maya, "private", "Solo", "07:00", capacity=1)
    for title, status, at in (("Gone1", "cancelled", "18:00"), ("Gone2", "declined", "19:00"), ("Gone3", "expired", "20:00")):
        session_id = await people.series(teacher, kind="private", title=title, capacity=1, priceCents=0, methods=[], audience="all", startTime=at)
        booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session_id}, timeout=120.0)
        assert booked.status_code == 201, booked.text[:300]
        await database.query("UPDATE bookings SET status = $2 WHERE id = $1", [booked.json()["booking"]["id"], status])
    await _camp_reg(database, teacher["providerId"], maya["playerId"], "Maya Chen", maya["userId"], "cancelled")
    theirs = await people.series(other, kind="hitting", title="Theirs", capacity=1, priceCents=0, methods=[], audience="all", startTime="07:00")
    await _join(api, keyed(await on_the_phone(other)), maya)
    other_booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": theirs}, timeout=120.0)
    assert other_booked.status_code == 201, other_booked.text[:300]
    rows = await _kinds(api, thead)
    assert next(r for r in rows if r[0] == "Maya Chen") == ["Maya Chen", ["private"]]
    assert next(r for r in rows if r[0] == "Leo Kim") == ["Leo Kim", []]
