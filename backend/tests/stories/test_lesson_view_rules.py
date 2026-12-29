import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, ended, player
from tests.stories.test_progress_lessons import completed_world


async def kid_world(api: httpx.AsyncClient) -> dict:
    teacher, teacher_headers = await coach("Kid Lesson Coach")
    dave, dave_headers = await player("Dave Lesson")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Kim Lesson", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    group = await world.lesson(teacher, title="Kid Clinic", audience="juniors", capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    made = await book(api, dave, row["id"], playerIds=[kid.json()["id"]])
    await ended(row["id"])
    await db.db.query("UPDATE bookings SET status = 'attended' WHERE id = $1", [made["booking"]["id"]])
    return {
        "teacher": teacher,
        "teacher_headers": teacher_headers,
        "dave": dave,
        "dave_headers": dave_headers,
        "kid": kid.json()["id"],
        "session": row["id"],
    }


async def test_kid_lesson_edit_views_and_history(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await kid_world(api)
    worked = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['kid']}/skills", headers=w["teacher_headers"], json={"skills": ["serve"]})
    assert worked.status_code == 200, worked.text[:300]
    assert worked.json()["workedOn"]["skills"] == ["serve"]
    guardian = await api.get(f"/v1/sessions/{w['session']}/players/{w['kid']}", headers=w["dave_headers"])
    assert guardian.status_code == 200, guardian.text[:300]
    assert guardian.json()["role"] == "learner"
    history = await api.get(f"/v1/players/{w['kid']}/lessons", headers=w["dave_headers"])
    assert history.status_code == 200, history.text[:300]
    assert [h["sessionId"] for h in history.json()["items"]] == [w["session"]]
    assert w["teacher"]["providerId"] is not None


async def test_blocked_guardian_cannot_view_kid_lesson(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await kid_world(api)
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [w["teacher"]["providerId"], w["dave"]["userId"]])
    refused = await api.get(f"/v1/sessions/{w['session']}/players/{w['kid']}", headers=w["dave_headers"])
    assert refused.status_code == 404, refused.text[:200]
    w2 = await completed_world(api)
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w2["teacher"]["userId"], w2["maya"]["userId"]])
    refused = await api.get(f"/v1/sessions/{w2['session']}/players/{w2['maya']['playerId']}", headers=w2["teacher_headers"])
    assert refused.status_code == 404, refused.text[:200]


async def test_lesson_view_refusals(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await kid_world(api)
    assert (await api.get("/v1/sessions/ses_missing/players/plr_missing", headers=w["teacher_headers"])).status_code == 404
    stranger, stranger_headers = await player("Strange Viewer")
    assert (await api.get(f"/v1/sessions/{w['session']}/players/{w['kid']}", headers=stranger_headers)).status_code == 404
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [w["session"]])
    assert (await api.get(f"/v1/sessions/{w['session']}/players/{w['kid']}", headers=w["teacher_headers"])).status_code == 404
    assert stranger["userId"] is not None


async def test_upcoming_private_lesson_view_has_no_note_or_roster(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Private Viewer")
    maya, _ = await player("Maya Private")
    group = await world.lesson(teacher, kind="private", title="Solo Lesson", capacity=1)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    made = await book(api, maya, row["id"])
    [player_id] = await db.db.query("SELECT player_id FROM bookings WHERE id = $1", [made["booking"]["id"]])
    seen = await api.get(f"/v1/sessions/{row['id']}/players/{player_id['player_id']}", headers=teacher_headers)
    assert seen.status_code == 200, seen.text[:300]
    assert "note" not in seen.json() and "roster" not in seen.json()
    assert seen.json()["mayEdit"] is False
    assert maya["userId"] is not None and teacher["providerId"] is not None


async def test_hitting_lesson_view_and_history(api: httpx.AsyncClient, database: db.Db) -> None:
    sam, sam_headers = await coach("Sam Hitter")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(sam_headers), json={"offersHitting": True, "offersCoaching": False})
    assert hitting.status_code == 200, hitting.text[:300]
    hit = await world.lesson(sam, kind="hitting", title="Hit Session", capacity=1)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [hit["offering"]["id"]])
    maya, maya_headers = await player("Maya Hitter")
    made = await book(api, maya, row["id"])
    await ended(row["id"])
    await db.db.query("UPDATE bookings SET status = 'attended' WHERE id = $1", [made["booking"]["id"]])
    [player_id] = await db.db.query("SELECT player_id FROM bookings WHERE id = $1", [made["booking"]["id"]])
    seen = await api.get(f"/v1/sessions/{row['id']}/players/{player_id['player_id']}", headers=sam_headers)
    assert seen.status_code == 200, seen.text[:300]
    assert seen.json()["progressAvailable"] is False
    assert "workedOn" not in seen.json() and "radar" not in seen.json()
    refused = await api.put(f"/v1/coach/sessions/{row['id']}/players/{player_id['player_id']}/skills", headers=sam_headers, json={"skills": ["serve"]})
    assert refused.status_code == 400, refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "hitting_no_progress"
    history = await api.get(f"/v1/players/{player_id['player_id']}/lessons", headers=maya_headers)
    assert history.status_code == 200, history.text[:300]
    [entry] = history.json()["items"]
    assert entry["recapPreview"] is None and entry["workedOnText"] is None


async def test_lesson_note_validation_and_long_emoji_recap(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await kid_world(api)
    bad = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['kid']}/note", headers=w["teacher_headers"], json={"note": "bad\x00note"})
    assert bad.status_code == 422, bad.text[:200]
    assert bad.json()["error"]["details"]["reason"] == "note_invalid"
    long_note = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['kid']}/note", headers=w["teacher_headers"], json={"note": "x" * 2001})
    assert long_note.status_code == 422, long_note.text[:200]
    assert long_note.json()["error"]["details"]["reason"] == "note_too_long"
    emoji = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['kid']}/note", headers=w["teacher_headers"], json={"note": "🎾" * 100})
    assert emoji.status_code == 200, emoji.text[:300]
    history = await api.get(f"/v1/players/{w['kid']}/lessons", headers=w["dave_headers"])
    assert history.status_code == 200, history.text[:300]
    [entry] = history.json()["items"]
    assert entry["hasRecap"] is True
    assert entry["recapPreview"] is not None and len(entry["recapPreview"]) < 100
