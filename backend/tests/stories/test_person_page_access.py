import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed


async def _page(api: httpx.AsyncClient, thead: dict, player_id: str) -> httpx.Response:
    return await api.get(f"/v1/coach/players/{player_id}", headers=thead, timeout=120.0)


async def _client_player(api: httpx.AsyncClient, teacher: dict, name: str = "Maya Chen") -> tuple[dict, str]:
    person, _ = await people.player(name)
    await people.make_client(api, teacher, person)
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [person["userId"]])
    return person, row["id"]


async def test_past_sessions_fill_history(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, player_id = await _client_player(api, teacher)
    lesson = await world.lesson(teacher, title="Drills", startDate=world.in_days(3))
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    await people.book(api, person, session["id"], method="cash")
    await database.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session["id"]])
    await database.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1", [session["id"]])
    page = await _page(api, thead, player_id)
    assert page.status_code == 200, page.text[:300]
    [row] = page.json()["history"]["rows"]
    assert (row["sessionId"], row["came"], row["text"]) == (session["id"], True, "Came")


async def test_blocked_pair_reads_blocked_page(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, player_id = await _client_player(api, teacher)
    started = await api.post("/v1/threads", headers=keyed(await on_the_phone(person)), json={"providerId": teacher["providerId"]}, timeout=120.0)
    assert started.status_code == 201, started.text[:300]
    blocked = await api.put(f"/v1/threads/{started.json()['threadId']}/block", headers=thead, timeout=120.0)
    assert blocked.status_code == 204, blocked.text[:300]
    page = await _page(api, thead, player_id)
    assert page.status_code == 200, page.text[:300]
    body = page.json()
    assert body["family"] == []
    assert body["paid"] == {"notPaidCents": 0, "text": "All paid"}
    assert body["comingUp"]["rows"] == []
    assert body["bookFor"] is None
    assert body["blocked"] == "byMe"


async def test_non_coach_refused_unknown_player_is_404(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    _, player_id = await _client_player(api, teacher)
    person, _ = await people.player("Dave Kim")
    refused = await _page(api, keyed(await on_the_phone(person)), player_id)
    assert refused.status_code == 403, refused.text[:300]
    assert refusal(await _page(api, thead, "ply_missing"))[0:2] == (404, "not_found")


async def test_blocked_by_them_reads_by_them(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, player_id = await _client_player(api, teacher)
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [person["userId"], teacher["userId"]])
    page = await _page(api, thead, player_id)
    assert page.status_code == 200, page.text[:300]
    assert page.json()["blocked"] == "byThem"


async def test_blocked_page_redacts_name_age_photo(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, player_id = await _client_player(api, teacher)
    started = await api.post("/v1/threads", headers=keyed(await on_the_phone(person)), json={"providerId": teacher["providerId"]}, timeout=120.0)
    assert started.status_code == 201, started.text[:300]
    blocked = await api.put(f"/v1/threads/{started.json()['threadId']}/block", headers=thead, timeout=120.0)
    assert blocked.status_code == 204, blocked.text[:300]
    page = await _page(api, thead, player_id)
    assert page.status_code == 200, page.text[:300]
    body = page.json()
    assert body["playerName"] == "Maya"
    assert body["age"] is None
    assert body["photoUrl"] is None
