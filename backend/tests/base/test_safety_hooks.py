import httpx
import pytest_asyncio

from app.core import db
from app.core.db import tx
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session as open_session
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.blocking import block
from app.main import app
from tests import world
from tests.coverage import recorded
from tests.stories import people as story_people
from tests.stories.conftest import Client as KeyedClient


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


async def _coach_and_student(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    coach_session = await open_session(db.db, coach["userId"], "app")
    coach_headers = {"authorization": f"Bearer {coach_session['token']}"}
    _sam, sam_phone = await _booker(api, "Sam Park", "usr_phasecsam1", "+14155550169")
    [code] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=sam_phone, json={"code": code["code"]})
    assert joined.status_code in (200, 201), joined.text[:200]
    day = world.in_days(5)
    clinic = await world.lesson(coach, title="Clinic", capacity=6, methods=["cash"], priceCents=3000, startDate=day, startTime="17:00")
    [clinic_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [clinic["offering"]["id"]])
    return {"coach": coach, "coach_headers": coach_headers, "sam_phone": sam_phone, "clinic_id": clinic_id["id"]}


async def _block(provider_id: str, user_id: str) -> None:
    async with tx() as t:
        effects = await block(t, provider_id, user_id)
    await run_effects(db.db, effects)


async def test_blocked_person_cannot_book_camp_move_or_be_added(api: httpx.AsyncClient, database: db.Db) -> None:
    env = await _coach_and_student(api)
    coach, coach_headers, sam_phone = env["coach"], env["coach_headers"], env["sam_phone"]
    day6 = world.in_days(6)
    other = await world.lesson(coach, title="Other", capacity=6, methods=["cash"], priceCents=3000, startDate=day6, startTime="17:00")
    [other_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [other["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=sam_phone, json={"sessionId": env["clinic_id"], "method": "cash"})
    assert booked.status_code == 201, booked.text[:300]
    camp = await story_people.make_camp(
        api, coach_headers, ["cash"], options=[{"label": "Whole camp", "priceCents": 20000}], audience="adults", days=20, capacity=10
    )
    [sam] = await db.db.query("SELECT id AS user_id FROM users WHERE display_name = 'Sam Park'")
    [sam_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [sam["user_id"]])
    await _block(coach["providerId"], sam["user_id"])
    refused = {"error": {"code": "forbidden"}}
    again = await api.post("/v1/bookings", headers=sam_phone, json={"sessionId": other_id["id"], "method": "cash"})
    assert again.status_code == 403 and again.json()["error"]["code"] == refused["error"]["code"], again.text[:200]
    register = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=sam_phone,
        json={"optionId": camp["option_id"], "playerId": sam_player["id"], "photoConsent": True, "method": "cash"},
    )
    assert register.status_code == 403, register.text[:200]
    moved = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/move", headers=sam_phone, json={"sessionId": other_id["id"]})
    assert moved.status_code == 403, moved.text[:200]
    added = await api.post(f"/v1/coach/sessions/{other_id['id']}/players", headers=coach_headers, json={"playerId": sam_player["id"]})
    assert added.status_code == 403, added.text[:200]


async def test_first_booking_starts_the_one_to_one_with_a_line_per_side(api: httpx.AsyncClient, database: db.Db) -> None:
    env = await _coach_and_student(api)
    coach = env["coach"]
    _kim, kim_phone = await _booker(api, "Kim Lee", "usr_phaseckim2", "+14155550168")
    [kim] = await db.db.query("SELECT id AS user_id FROM users WHERE display_name = 'Kim Lee'")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [kim["user_id"]])
    await db.db.query("DELETE FROM messages; DELETE FROM conversation_members; DELETE FROM conversations")
    booked = await api.post("/v1/bookings", headers=kim_phone, json={"sessionId": env["clinic_id"], "method": "cash"})
    assert booked.status_code == 201, booked.text[:300]
    [convo] = await db.db.query("SELECT kind FROM conversations WHERE kind = 'direct'")
    assert convo["kind"] == "direct"
    [first_lines] = await db.db.query(
        "SELECT array_agg(m.body ORDER BY m.created_at) AS bodies FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.kind = 'direct'"
    )
    assert first_lines["bodies"] == [
        f"Kim’s spot in Clinic is booked for {world.day_text(5)} at 5 PM.",
        f"Your spot in Clinic with Alex is booked for {world.day_text(5)} at 5 PM.",
    ]
    day6 = world.in_days(6)
    private = await world.lesson(
        coach, kind="private", title="Private lesson", capacity=1, methods=["cash"], priceCents=9000, startDate=day6, startTime="10:00"
    )
    [private_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [private["offering"]["id"]])
    second = await api.post("/v1/bookings", headers=kim_phone, json={"sessionId": private_id["id"], "method": "cash"})
    assert second.status_code == 201, second.text[:300]
    [all_lines] = await db.db.query(
        "SELECT array_agg(m.body ORDER BY m.created_at) AS bodies FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.kind = 'direct'"
    )
    assert all_lines["bodies"][2:] == [
        f"Kim booked a private lesson for {world.day_text(6)} at 10 AM.",
        f"You booked a private lesson with Alex for {world.day_text(6)} at 10 AM.",
    ]
    [coach_row] = await db.db.query("SELECT id AS user_id FROM users WHERE display_name = 'Alex Rivera'")
    coach_session = await open_session(db.db, coach_row["user_id"], "app")
    coach_headers = {"authorization": f"Bearer {coach_session['token']}"}
    moved = await api.post(f"/v1/coach/sessions/{private_id['id']}/move", headers=coach_headers, json={"startTime": "11:00"})
    assert moved.status_code in (200, 201), moved.text[:300]
    cancelled = await api.post(f"/v1/coach/sessions/{env['clinic_id']}/cancel", headers=coach_headers, json={"reason": "Rain"})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    day7 = world.in_days(7)
    second_private = await world.lesson(
        coach, kind="private", title="Private lesson 2", capacity=1, methods=["cash"], priceCents=9000, startDate=day7, startTime="10:00"
    )
    [second_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [second_private["offering"]["id"]])
    third = await api.post("/v1/bookings", headers=kim_phone, json={"sessionId": second_id["id"], "method": "cash"})
    assert third.status_code == 201, third.text[:300]
    kinds = await db.db.query(
        "SELECT COALESCE(update_kind, system_kind) AS kind FROM messages m JOIN conversations c ON c.id = m.conversation_id"
        " WHERE c.kind = 'direct' ORDER BY m.created_at"
    )
    assert [k["kind"] for k in kinds] == [
        "booking_confirmed",
        "booking_confirmed",
        "booking_confirmed",
        "booking_confirmed",
        "booking_moved",
        "booking_moved",
        "booking_cancelled",
        "booking_cancelled",
        "booking_confirmed",
        "booking_confirmed",
    ]


async def test_second_message_pushes_without_emailing_again(api: httpx.AsyncClient, database: db.Db) -> None:
    env = await _coach_and_student(api)
    coach = env["coach"]
    opened = await api.post("/v1/threads", headers=env["sam_phone"], json={"providerId": coach["providerId"]})
    assert opened.status_code == 201, opened.text[:300]
    thread_id = opened.json()["threadId"]
    for body in ["Running 5 minutes late", "Parking now"]:
        sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=env["sam_phone"], json={"body": body})
        assert sent.status_code == 201, sent.text[:300]
    rows = await db.db.query(
        "SELECT email_status AS email FROM notifications WHERE user_id = $1 AND kind LIKE 'message.%' ORDER BY created_at, id",
        [coach["userId"]],
    )
    assert [r["email"] for r in rows] == [rows[0]["email"], "skipped"]
    assert rows[0]["email"] in ("pending", "sent")


async def test_chat_badge_counts_until_the_coach_answers(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    coach_session = await open_session(db.db, coach["userId"], "app")
    coach_headers = {"authorization": f"Bearer {coach_session['token']}"}
    _kim, kim_phone = await _booker(api, "Kim Lee", "usr_phaseckim4", "+14155550167")
    [code] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    assert (await api.post("/v1/me/coaches", headers=kim_phone, json={"code": code["code"]})).status_code in (200, 201)
    opened = await api.post("/v1/threads", headers=kim_phone, json={"providerId": coach["providerId"]})
    assert opened.status_code == 201, opened.text[:300]
    thread_id = opened.json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=kim_phone, json={"body": "Do you have room for my son on Saturdays?"})
    assert sent.status_code == 201, sent.text[:300]
    listed = await api.get("/v1/threads", headers=coach_headers)
    assert listed.status_code == 200, listed.text[:200]
    row = next(t for t in listed.json()["items"] if t["id"] == thread_id)
    assert row["unread"] == 1
    answered = await api.post(f"/v1/threads/{thread_id}/messages", headers=coach_headers, json={"body": "Yes, 9am works."})
    assert answered.status_code == 201, answered.text[:300]
    listed = await api.get("/v1/threads", headers=coach_headers)
    row = next(t for t in listed.json()["items"] if t["id"] == thread_id)
    assert row["unread"] == 0
