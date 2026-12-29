from datetime import timedelta
from uuid import uuid4

import httpx

from app.core import db
from app.shared.time_display import format_date_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed
from tests.world import junior


async def _page(api: httpx.AsyncClient, thead: dict, player_id: str) -> httpx.Response:
    return await api.get(f"/v1/coach/clients/{player_id}", headers=thead, timeout=120.0)


async def _pack(
    database: db.Db,
    coach: dict,
    owner_id: str,
    kinds: list,
    duration: int | None,
    total: int,
    used: int,
    expires: str | None = None,
) -> None:
    package_id = f"pkg_{uuid4().hex[:12]}"
    await database.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Fixture pack', $3, 8000, $4, $5)",
        [package_id, coach["providerId"], total, kinds, duration],
    )
    await database.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, credits_used, status, expires_at)"
        " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9)",
        [f"pkp_{uuid4().hex[:12]}", package_id, coach["providerId"], owner_id, kinds, total, duration, used, expires],
    )


async def test_prepaid_reads_through_http(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    await database.query("UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1", [teacher["providerId"]])
    maya, _ = await people.player("Maya Chen")
    page = await api.get("/v1/coach/invite-page", headers=thead, timeout=120.0)
    code = page.json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post("/v1/me/coaches", headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"code": code}, timeout=120.0)
    assert joined.status_code == 201, joined.text[:300]
    [player] = await database.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    exp = world.now_utc() + timedelta(days=30)
    exp_iso = exp.strftime("%Y-%m-%dT%H:%M:%S.000Z")
    exp_use_by = "Use by " + format_date_time(exp, "America/Los_Angeles", {"weekday": None, "hour": None, "minute": None, "year": "numeric"})
    await _pack(database, teacher, maya["userId"], ["private"], 60, 10, 4, exp_iso)
    await _pack(database, teacher, maya["userId"], ["group", "hitting"], 90, 5, 0, None)
    dave, _ = await people.player("Dave Kim")
    kid = await junior(dave, "Leo Kim", 2015)
    joined_kid = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"code": code, "playerId": kid["id"]},
        timeout=120.0,
    )
    assert joined_kid.status_code == 201, joined_kid.text[:300]
    await _pack(database, teacher, dave["userId"], ["private"], 45, 6, 1, None)
    adult = await _page(api, thead, player["id"])
    assert adult.status_code == 200, adult.text[:300]
    rows = adult.json()["prepaid"]["rows"]
    assert len(rows) == 2
    assert (rows[0]["label"], rows[0]["text"], rows[0]["useByText"]) == ("Private lessons · 60 min", "6 of 10 left", exp_use_by)
    child = await _page(api, thead, kid["id"])
    assert child.status_code == 200, child.text[:300]
    [crow] = child.json()["prepaid"]["rows"]
    assert (crow["label"], crow["text"], crow["useByText"]) == ("Private lessons · 45 min", "5 of 6 left", None)
    outsider = await _page(api, keyed(await on_the_phone(maya)), player["id"])
    assert outsider.status_code == 403, outsider.text[:200]
    bare = await api.get(f"/v1/coach/clients/{player['id']}", timeout=120.0)
    assert bare.status_code == 401, bare.text[:200]


async def test_coming_up_rows_carry_kind(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Kind Clinic", capacity=4, priceCents=0, methods=[], audience="juniors")
    parent, _ = await people.player("Kind Parent")
    kid = await junior(parent, "Kind Kid", 2016)
    await database.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    booked = await api.post(
        "/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session_id, "playerIds": [kid["id"]], "method": "cash"}, timeout=120.0
    )
    assert booked.status_code == 201, booked.text[:300]
    page = await _page(api, thead, kid["id"])
    assert page.status_code == 200, page.text[:300]
    coming = page.json()["comingUp"]
    assert coming is not None
    assert len(coming["rows"]) > 0
    assert all(r["kind"] == "group" for r in coming["rows"])
