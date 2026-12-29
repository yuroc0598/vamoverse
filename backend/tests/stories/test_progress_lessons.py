from typing import Any

import httpx

from app.core import db
from tests import world
from tests.stories.people import book, coach, ended, player


async def completed_world(api: httpx.AsyncClient) -> dict:
    teacher, teacher_headers = await coach("Lesson Coach")
    maya, maya_headers = await player("Maya Lesson")
    group = await world.lesson(teacher, title="Done Clinic", capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    made = await book(api, maya, row["id"])
    await ended(row["id"])
    await db.db.query("UPDATE bookings SET status = 'attended' WHERE id = $1", [made["booking"]["id"]])
    return {
        "teacher": teacher,
        "teacher_headers": teacher_headers,
        "maya": maya,
        "maya_headers": maya_headers,
        "session": row["id"],
        "booking": made["booking"]["id"],
    }


async def lesson(api: httpx.AsyncClient, headers: dict, session: str, player_id: str) -> dict:
    got = await api.get(f"/v1/sessions/{session}/players/{player_id}", headers=headers)
    assert got.status_code == 200, got.text[:300]
    return got.json()


async def test_lesson_view_for_coach_and_learner(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await completed_world(api)
    seen = await lesson(api, w["teacher_headers"], w["session"], w["maya"]["playerId"])
    assert seen["role"] == "coach" and seen["mayEdit"] is True
    assert seen["levels"] is not None and seen["playerTags"] == []
    mine = await lesson(api, w["maya_headers"], w["session"], w["maya"]["playerId"])
    assert mine["role"] == "learner" and mine["mayEdit"] is False
    assert mine["note"] is None
    assert "roster" not in mine
    assert [r["playerId"] for r in seen["roster"]] == [w["maya"]["playerId"]]
    history = await api.get(f"/v1/players/{w['maya']['playerId']}/lessons", headers=w["maya_headers"])
    assert history.status_code == 200, history.text[:300]
    assert [h["sessionId"] for h in history.json()["items"]] == [w["session"]]


async def test_lesson_history_carries_a_recap_preview_of_the_note(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await completed_world(api)

    async def preview() -> Any:
        history = await api.get(f"/v1/players/{w['maya']['playerId']}/lessons", headers=w["maya_headers"])
        assert history.status_code == 200, history.text[:300]
        [row] = history.json()["items"]
        assert row["hasRecap"] is True
        return row["recapPreview"]

    noted = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/note", headers=w["teacher_headers"], json={"note": "Short recap"})
    assert noted.status_code == 200, noted.text[:300]
    assert await preview() == "Short recap"
    long_note = "y" * 78 + "\U0001f1fa\U0001f1f8z"
    noted = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/note", headers=w["teacher_headers"], json={"note": long_note})
    assert noted.status_code == 200, noted.text[:300]
    assert await preview() == "y" * 78 + "\u2026"
    accented = await api.put(
        f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/note",
        headers=w["teacher_headers"],
        json={"note": "y" * 79 + "\u0301" + "z" * 5},
    )
    assert accented.status_code == 200, accented.text[:300]
    assert await preview() == "y" * 78 + "\u2026"
    plain = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/note", headers=w["teacher_headers"], json={"note": "w" * 85})
    assert plain.status_code == 200, plain.text[:300]
    assert await preview() == "w" * 79 + "\u2026"


async def test_lesson_worked_on_note_and_level(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await completed_world(api)
    worked = await api.put(
        f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/skills",
        headers=w["teacher_headers"],
        json={"skills": ["serve", "forehand"]},
    )
    assert worked.status_code == 200, worked.text[:300]
    assert worked.json()["workedOn"]["skills"] == ["forehand", "serve"]
    noted = await api.put(
        f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/note",
        headers=w["teacher_headers"],
        json={"note": "Great footwork"},
    )
    assert noted.status_code == 200, noted.text[:300]
    assert noted.json()["note"] == "Great footwork"
    assert (await lesson(api, w["maya_headers"], w["session"], w["maya"]["playerId"]))["note"] == "Great footwork"
    cleared = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/note", headers=w["teacher_headers"], json={})
    assert cleared.status_code == 200, cleared.text[:300]
    assert cleared.json()["note"] is None
    blank = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/note", headers=w["teacher_headers"], json={"note": "   "})
    assert blank.status_code == 200, blank.text[:300]
    assert blank.json()["note"] is None
    leveled = await api.put(
        f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/levels/serve",
        headers=w["teacher_headers"],
        json={"tier": 3},
    )
    assert leveled.status_code == 200, leveled.text[:300]
    assert [a["tier"] for a in leveled.json()["levels"]["axes"] if a["skill"] == "serve"] == [3]
    bad = await api.put(
        f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/levels/serve",
        headers=w["teacher_headers"],
        json={"tier": 9},
    )
    assert bad.status_code == 422, bad.text[:200]


async def test_lesson_edits_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await completed_world(api)
    _, other_headers = await coach("Other Coach")
    refused = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/skills", headers=other_headers, json={"skills": ["serve"]})
    assert refused.status_code == 404, refused.text[:200]
    refused = await api.put(f"/v1/coach/sessions/{w['session']}/players/{w['maya']['playerId']}/note", headers=other_headers, json={"note": "Hi"})
    assert refused.status_code == 404, refused.text[:200]
    future = await world.lesson(w["teacher"], title="Future Clinic", capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [future["offering"]["id"]])
    made = await book(api, w["maya"], row["id"])
    [player_id] = await db.db.query("SELECT player_id FROM bookings WHERE id = $1", [made["booking"]["id"]])
    early = await api.put(
        f"/v1/coach/sessions/{row['id']}/players/{player_id['player_id']}/skills",
        headers=w["teacher_headers"],
        json={"skills": ["serve"]},
    )
    assert early.status_code == 409, early.text[:200]
    assert early.json()["error"]["details"]["reason"] == "lesson_not_completed"
