from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
import pytest
import pytest_asyncio

from app.core import clock, db
from app.domains.accounts.types import Actor
from app.domains.bookings.coach_schemas import AddPlayer
from app.domains.bookings.service import coach_sessions as coach_sessions_svc
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone


@pytest_asyncio.fixture
async def past_lesson() -> tuple[Actor, Actor, str, str, str]:
    teacher = await world.coach("Coach Carter")
    payer = await world.player("Payer Pat")
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    [plrow] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [payer["userId"]])
    assert teacher["providerId"] is not None
    await join_coach(payer, prow["code"], plrow["id"])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=0, methods=[], startDate=world.in_days(2))
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    placed = await coach_sessions_svc.add_player_to_session(db.db, teacher["providerId"], session["id"], AddPlayer(player_id=plrow["id"], all_future=False))
    await db.db.query("UPDATE bookings SET status = 'attended' WHERE id = $1", [placed["results"][0]["bookingId"]])
    return teacher, payer, plrow["id"], session["id"], placed["results"][0]["bookingId"]


async def test_a_lesson_roundtrip(api: httpx.AsyncClient, past_lesson: tuple[Actor, Actor, str, str, str]) -> None:
    teacher, payer, player_id, session_id, booking_id = past_lesson
    clock.pin(datetime.now(ZoneInfo("UTC")) + timedelta(days=40))
    try:
        await _lesson_roundtrip(api, teacher, payer, player_id, session_id, booking_id)
    finally:
        clock.pin(None)


async def _lesson_roundtrip(api: httpx.AsyncClient, teacher: Actor, payer: Actor, player_id: str, session_id: str, booking_id: str) -> None:
    coach = await on_the_phone(teacher)
    base = f"/v1/coach/sessions/{session_id}/players/{player_id}"
    noted = (await api.put(f"{base}/note", headers=coach, json={"note": "Great serve"})).json()
    assert noted["note"] == "Great serve"
    worked = (await api.put(f"{base}/skills", headers=coach, json={"skills": ["serve", "forehand"]})).json()
    assert worked["workedOn"]["skills"] == ["forehand", "serve"]
    leveled = (await api.put(f"{base}/levels/serve", headers=coach, json={"tier": 4})).json()
    by_skill = {axis["skill"]: axis["tier"] for axis in leveled["levels"]["axes"]}
    assert by_skill["serve"] == 4
    seen = (await api.get(f"/v1/sessions/{session_id}/players/{player_id}", headers=coach)).json()
    assert (seen["role"], seen["mayEdit"]) == ("coach", True)
    history = (await api.get(f"/v1/players/{player_id}/lessons", headers=await on_the_phone(payer))).json()
    assert [row["sessionId"] for row in history["items"]] == [session_id]
    assert history["nextCursor"] is None
    progress = (await api.get(f"/v1/players/{player_id}/progress", headers=await on_the_phone(payer))).json()
    assert {axis["skill"]: axis["tier"] for axis in progress["axes"]}["serve"] == 4
    moved = (await api.put(f"/v1/coach/players/{player_id}/progress/serve", headers=coach, json={"tier": 5})).json()
    assert {axis["skill"]: axis["tier"] for axis in moved["axes"]}["serve"] == 5
    tagged = (await api.put(f"/v1/bookings/{booking_id}/skills", headers=await on_the_phone(payer), json={"skills": ["serve"]})).json()
    assert tagged["skills"] == ["serve"]


async def test_hitter_reads_sessions_below_skills(api: httpx.AsyncClient, past_lesson: tuple[Actor, Actor, str, str, str]) -> None:
    teacher, _, player_id, _, _ = past_lesson
    await db.db.query("UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    axes = (await api.get(f"/v1/players/{player_id}/progress", headers=await on_the_phone(teacher))).json()["axes"]
    assert {a["lessonsText"] for a in axes} == {"No sessions yet"}


async def test_hitting_sessions_count_for_hitters(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Holly Hitter")
    await db.db.query("UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    payer = await world.player("Sam Slugger")
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    [plrow] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [payer["userId"]])
    await join_coach(payer, prow["code"], plrow["id"])
    lesson = await world.lesson(teacher, kind="hitting", capacity=1, priceCents=0, methods=[])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    placed = await coach_sessions_svc.add_player_to_session(db.db, teacher["providerId"], session["id"], AddPlayer(player_id=plrow["id"], all_future=False))
    await db.db.query("UPDATE bookings SET status = 'attended' WHERE id = $1", [placed["results"][0]["bookingId"]])
    axes = (await api.get(f"/v1/players/{plrow['id']}/progress", headers=await on_the_phone(teacher))).json()["axes"]
    assert {a["lessonsText"] for a in axes} == {"1 session"}


async def test_progress_summary(api: httpx.AsyncClient, past_lesson: tuple[Actor, Actor, str, str, str]) -> None:
    teacher, payer, player_id, _, _ = past_lesson
    coach = await on_the_phone(teacher)
    base = f"/v1/coach/players/{player_id}/progress"
    assert (await api.get(f"/v1/players/{player_id}/progress", headers=await on_the_phone(payer))).json()["summary"] is None
    assert (await api.put(f"{base}/forehand", headers=coach, json={"tier": 4})).json()["summary"] is None
    assert (await api.put(f"{base}/mental", headers=coach, json={"tier": 2})).json()["summary"] == {"strongest": "Forehand 4", "needsWork": "Mental 2"}
    await api.put(f"{base}/return", headers=coach, json={"tier": 1})
    assert (await api.put(f"{base}/strategy", headers=coach, json={"tier": 1})).json()["summary"] == {"strongest": "Forehand 4", "needsWork": "Strategy 1"}
    await api.put(f"{base}/mental", headers=coach, json={"tier": 4})
    await api.put(f"{base}/return", headers=coach, json={"tier": 4})
    assert (await api.put(f"{base}/strategy", headers=coach, json={"tier": 4})).json()["summary"] is None


async def test_history_day_has_no_weekday(api: httpx.AsyncClient, past_lesson: tuple[Actor, Actor, str, str, str]) -> None:
    teacher, payer, player_id, session_id, _ = past_lesson
    [slot] = await db.db.query("SELECT s.starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [session_id])
    zone = ZoneInfo(slot["timezone"])
    zoned = slot["starts_at"].astimezone(zone)
    at = datetime.now(ZoneInfo("UTC")) + timedelta(days=40)
    want = f"{zoned.strftime('%b')} {zoned.day}" + ("" if zoned.year == at.astimezone(zone).year else f", {zoned.year}")
    clock.pin(at)
    try:
        history = (await api.get(f"/v1/players/{player_id}/lessons", headers=await on_the_phone(payer))).json()
        [row] = [r for r in history["items"] if r["sessionId"] == session_id]
        assert (row["dateText"], len(row["weekdayText"])) == (want, 3)
        seen = (await api.get(f"/v1/sessions/{session_id}/players/{player_id}", headers=await on_the_phone(teacher))).json()
        assert (seen["session"]["dateText"], len(seen["session"]["weekdayText"])) == (want, 3)
    finally:
        clock.pin(None)


async def test_focus_roundtrip(api: httpx.AsyncClient, past_lesson: tuple[Actor, Actor, str, str, str]) -> None:
    teacher, _, _, session_id, _ = past_lesson
    coach = await on_the_phone(teacher)
    [offering] = await db.db.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [session_id])
    focused = (await api.put(f"/v1/coach/sessions/{session_id}/skills", headers=coach, json={"skills": ["footwork"]})).json()
    assert focused["skills"] == ["footwork"]
    usual = (await api.put(f"/v1/coach/offerings/{offering['id']}/skills", headers=coach, json={"skills": ["serve"]})).json()
    assert (usual["offeringId"], usual["skills"]) == (offering["id"], ["serve"])


async def test_who_may_not(api: httpx.AsyncClient, past_lesson: tuple[Actor, Actor, str, str, str]) -> None:
    _teacher, _payer, player_id, session_id, booking_id = past_lesson

    base = f"/v1/coach/sessions/{session_id}/players/{player_id}"
    assert (await api.get(f"/v1/sessions/{session_id}/players/{player_id}")).status_code == 401
    outsider = await on_the_phone(await world.player("Outsider Ollie"))
    assert (await api.get(f"/v1/sessions/{session_id}/players/{player_id}", headers=outsider)).status_code == 404
    assert (await api.get(f"/v1/players/{player_id}/lessons", headers=outsider)).status_code == 404
    other_coach = await on_the_phone(await world.coach("Coach Other"))
    assert (await api.put(f"{base}/note", headers=other_coach, json={"note": "Mine"})).status_code == 404
    assert (await api.put(f"/v1/bookings/{booking_id}/skills", headers=other_coach, json={"skills": ["serve"]})).status_code == 404


async def test_day_plan_needs_a_camp_day(api: httpx.AsyncClient, past_lesson: tuple[Actor, Actor, str, str, str]) -> None:
    teacher, _, _, _, _ = past_lesson
    coach = await on_the_phone(teacher)
    missing = await api.put("/v1/host/events/evt_missing/days/day_missing/plan", headers=coach, json={"skills": ["serve"]})
    assert missing.status_code == 404
    bad_skills = await api.put("/v1/host/events/evt_missing/days/day_missing/plan", headers=coach, json={"skills": ["ballet"]})
    assert (bad_skills.status_code, bad_skills.json()["error"]["code"]) == (422, "invalid_input")


@pytest.mark.parametrize(
    ("method", "address", "sent"),
    [
        ("PUT", "note", {"note": "x" * 20001}),
        ("PUT", "note", {"note": 5}),
        ("PUT", "skills", {"skills": ["ballet"]}),
        ("PUT", "skills", {"skills": "serve"}),
        ("PUT", "levels/serve", {"tier": 9}),
        ("PUT", "levels/serve", {"tier": None}),
        ("PUT", "levels/ballet", {"tier": 3}),
    ],
)
async def test_wrong_lesson_fields_are_refused(api: httpx.AsyncClient, past_lesson: tuple, method: str, address: str, sent: dict[str, object]) -> None:
    teacher, _, player_id, session_id, _ = past_lesson
    coach = await on_the_phone(teacher)
    refused = await api.request(method, f"/v1/coach/sessions/{session_id}/players/{player_id}/{address}", headers=coach, json=sent)
    assert (refused.status_code, refused.json()["error"]["code"]) == (422, "invalid_input")
