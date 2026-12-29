import httpx
import pytest_asyncio

from app.core import db, settings
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session as open_session
from app.main import app
from tests import world
from tests.coverage import recorded
from tests.stories.conftest import Client as KeyedClient

THREADS = "/v1/threads"


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


async def _booker(api: httpx.AsyncClient, name: str, user_id: str, phone: str) -> tuple[dict, dict]:
    made = await ensure_actor(db.db, {"id": user_id, "email": f"{user_id}@example.com", "name": name})
    await db.db.query(
        "UPDATE users SET phone = $2, phone_verified_at = now(), adult_confirmed_at = now(), password_set_at = now() WHERE id = $1",
        [made["userId"], phone],
    )
    first = await open_session(db.db, made["userId"], "app")
    onboarded = await api.post(
        "/v1/me/onboarding",
        headers={"authorization": f"Bearer {first['token']}"},
        json={"displayName": name, "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}},
    )
    assert onboarded.status_code in (200, 201), onboarded.text[:200]
    await db.db.query("UPDATE users SET onboarded_at = now() WHERE id = $1", [made["userId"]])
    session = await open_session(db.db, made["userId"], "app")
    return made, {"authorization": f"Bearer {session['token']}"}


async def _series(teacher: dict, capacity: int = 4, **changes) -> list[str]:
    weekday = world.api_weekday(world.in_days(2))
    lesson = await world.lesson(
        teacher,
        title="Saturday Clinic",
        capacity=capacity,
        startDate=world.in_days(2),
        repeatWeekdays=[weekday],
        endDate=world.in_days(16),
        **changes,
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return [r["id"] for r in rows]


async def _book(api: httpx.AsyncClient, headers: dict, session_id: str) -> dict:
    booked = await api.post("/v1/bookings", headers=headers, json={"sessionId": session_id})
    assert booked.status_code == 201, booked.text[:300]
    return booked.json()


async def _open(api: httpx.AsyncClient, headers: dict, session_id: str) -> str:
    opened = await api.post(THREADS, headers=headers, json={"sessionId": session_id})
    assert opened.status_code == 201, opened.text[:300]
    return opened.json()["threadId"]


async def _list(api: httpx.AsyncClient, headers: dict) -> list:
    listed = await api.get(THREADS, headers=headers)
    assert listed.status_code == 200, listed.text[:200]
    return listed.json()["items"]


async def test_class_row_keeps_newest_date_message_across_refresh_and_read(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(None)
    coach = await world.coach()
    [sid, *_] = await _series(coach, chat="dates")
    _maya, phone = await _booker(api, "Maya Chen", "usr_rc80maya1", "+14155550193")
    await _book(api, phone, sid)
    thread_id = await _open(api, phone, sid)
    sent = await api.post(f"{THREADS}/{thread_id}/messages", headers=phone, json={"body": "See you Saturday"})
    assert sent.status_code == 201, sent.text[:300]

    listed = await _list(api, phone)
    [merged] = [t for t in listed if t["kind"] == "offering"]
    assert merged["sessionId"] is None
    assert merged["lastMessage"] == "See you Saturday"

    again = await _list(api, phone)
    assert [t["id"] for t in again if t["kind"] == "offering"] == [merged["id"]]
    [mem] = await db.db.query(
        'SELECT hidden_at AS hidden, left_at AS "left" FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
        [thread_id, _maya["userId"]],
    )
    assert mem["hidden"] is None and mem["left"] is None

    read = await api.put(f"{THREADS}/{thread_id}/read-position", headers=phone, json={"throughMessageId": sent.json()["id"]})
    assert read.status_code == 204, read.text[:200]
    after = await _list(api, phone)
    assert any(t["id"] == merged["id"] for t in after)


async def test_two_booked_dates_share_one_merged_row(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(None)
    coach = await world.coach()
    first, second = (await _series(coach, chat="dates"))[:2]
    assert first != second
    _maya, phone = await _booker(api, "Maya Chen", "usr_rc80maya2", "+14155550192")
    await _book(api, phone, first)
    await _book(api, phone, second)
    first_thread = await _open(api, phone, first)
    second_thread = await _open(api, phone, second)
    assert first_thread != second_thread
    sent = await api.post(f"{THREADS}/{second_thread}/messages", headers=phone, json={"body": "Second date here"})
    assert sent.status_code == 201, sent.text[:300]
    rows = await _list(api, phone)
    [merged] = [t for t in rows if t["kind"] == "offering"]
    assert merged["sessionId"] is None
    assert merged["lastMessage"] == "Second date here"
    assert first_thread


async def test_waitlisted_player_gets_no_thread_while_confirmed_side_posts(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(None)
    coach = await world.coach()
    [sid, *_] = await _series(coach, capacity=1, chat="dates")
    _maya, maya_phone = await _booker(api, "Maya Chen", "usr_rc80maya3", "+14155550191")
    _leo, leo_phone = await _booker(api, "Leo Park", "usr_rc80leo3", "+14155550190")
    await _book(api, maya_phone, sid)
    await _book(api, leo_phone, sid)
    mine = await api.get("/v1/bookings?scope=upcoming", headers=leo_phone)
    assert mine.status_code == 200, mine.text[:200]
    assert mine.json()["items"][0]["status"] == "waitlisted"
    refused = await api.post(THREADS, headers=leo_phone, json={"sessionId": sid})
    assert refused.status_code == 404, refused.text[:200]
    assert not [t for t in await _list(api, leo_phone) if t.get("sessionId") == sid]
    thread_id = await _open(api, maya_phone, sid)
    sent = await api.post(f"{THREADS}/{thread_id}/messages", headers=maya_phone, json={"body": "See you"})
    assert sent.status_code == 201, sent.text[:300]
    assert any(t["kind"] == "offering" and t["lastMessage"] == "See you" for t in await _list(api, maya_phone))


async def test_two_bookings_list_as_one_merged_class_row(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(None)
    coach = await world.coach()
    first, second = (await _series(coach, chat="dates"))[:2]
    _maya, phone = await _booker(api, "Maya Chen", "usr_rc80maya3", "+14155550183")
    await _book(api, phone, first)
    await _book(api, phone, second)
    rows = await _list(api, phone)
    merged = [t for t in rows if t["kind"] == "offering"]
    assert len(merged) == 1
    assert merged[0]["sessionId"] is None


async def test_one_off_offering_keeps_whole_offering_chat(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(None)
    coach = await world.coach()
    lesson = await world.lesson(coach, title="One-off Clinic", capacity=4, startDate=world.in_days(2))
    [only] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    _maya, phone = await _booker(api, "Maya Chen", "usr_rc80maya4", "+14155550184")
    await _book(api, phone, only["id"])
    rows = await _list(api, phone)
    assert len(rows) == 2
    by_kind = {t["kind"]: t for t in rows}
    assert sorted(by_kind) == ["direct", "offering"]
    assert by_kind["offering"].get("sessionId") != only["id"]
