import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import business_at


async def _world(api: httpx.AsyncClient) -> dict:
    teacher, coach = await people.coach()
    maya = await world.player("Maya Chen")
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": code["code"], "playerId": await people.player_id(maya["userId"])})
    assert joined.status_code in (200, 201), joined.text[:300]
    priv = await people.session_id(
        (await world.lesson(teacher, kind="private", title="Private", capacity=1, methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    await people.book(api, maya, priv, method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [priv])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1", [priv])
    return {"teacher": teacher, "coach": coach, "maya": maya, "priv": priv}


async def test_completed_boundary_is_the_exact_end_instant(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    await _db.db.query("UPDATE sessions SET starts_at = '2026-12-01 09:00:00+00', ends_at = '2026-12-01 10:00:00+00' WHERE id = $1", [w["priv"]])
    business_at("2026-12-01T09:59:59.000Z")
    early = await api.get(f"/v1/sessions/{w['priv']}/players/{maya_id}", headers=await on_the_phone(w["teacher"]))
    assert early.json()["mayEdit"] is False
    early_save = await api.put(f"/v1/coach/sessions/{w['priv']}/players/{maya_id}/note", headers=w["coach"], json={"note": "early"})
    assert refusal(early_save)[1:3] == ("conflict", "lesson_not_completed")
    business_at("2026-12-01T10:00:00.000Z")
    on_time = await api.get(f"/v1/sessions/{w['priv']}/players/{maya_id}", headers=await on_the_phone(w["teacher"]))
    assert on_time.json()["mayEdit"] is True
    saved = await api.put(f"/v1/coach/sessions/{w['priv']}/players/{maya_id}/note", headers=w["coach"], json={"note": "on time"})
    assert saved.json()["note"] == "on time"


async def test_moved_to_future_refuses_the_write(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    seen = await api.get(f"/v1/sessions/{w['priv']}/players/{maya_id}", headers=await on_the_phone(w["teacher"]))
    assert seen.json()["mayEdit"] is True
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '1 day', ends_at = now() + interval '1 day 1 hour' WHERE id = $1", [w["priv"]])
    late = await api.put(f"/v1/coach/sessions/{w['priv']}/players/{maya_id}/note", headers=w["coach"], json={"note": "late"})
    assert refusal(late)[1:3] == ("conflict", "lesson_not_completed")
    assert await _db.db.query("SELECT 1 FROM lesson_notes") == []


async def test_worked_on_counts_one_lesson_idempotently(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    maya = await on_the_phone(w["maya"])
    before = next(a["lessons"] for a in (await api.get(f"/v1/players/{maya_id}/progress", headers=maya)).json()["axes"] if a["skill"] == "serve")
    base = f"/v1/coach/sessions/{w['priv']}/players/{maya_id}"
    first = await api.put(f"{base}/skills", headers=w["coach"], json={"skills": ["serve", "footwork", "serve"]})
    assert first.json()["workedOn"] == {"skills": ["serve", "footwork"], "text": first.json()["workedOn"]["text"]}
    again = await api.put(f"{base}/skills", headers=w["coach"], json={"skills": ["serve", "footwork"]})
    assert again.json() == first.json()
    after = next(a["lessons"] for a in (await api.get(f"/v1/players/{maya_id}/progress", headers=maya)).json()["axes"] if a["skill"] == "serve")
    assert after == before + 1
    seen = await api.get(f"/v1/sessions/{w['priv']}/players/{maya_id}", headers=maya)
    assert seen.json()["workedOn"]["skills"] == ["serve", "footwork"]


async def test_note_autosave_trims_keeps_breaks_limits_and_clears(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    base = f"/v1/coach/sessions/{w['priv']}/players/{maya_id}"
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "  First\r\nSecond  "})).json()["note"] == "First\nSecond"
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "🎾" * 2000})).json()["note"] == "🎾" * 2000
    too_long = await api.put(f"{base}/note", headers=w["coach"], json={"note": "🎾" * 2001})
    assert refusal(too_long)[0:3] == (422, "invalid_input", "note_too_long")
    assert too_long.json()["error"]["details"]["max"] == 2000
    bad = await api.put(f"{base}/note", headers=w["coach"], json={"note": "a b"})
    bad = await api.put(f"{base}/note", headers=w["coach"], json={"note": "a\u0000b"})
    assert refusal(bad)[0:3] == (422, "invalid_input", "note_invalid")
    assert bad.status_code == 422, bad.text[:200]
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "Final"})).json()["note"] == "Final"
    assert len(await _db.db.query("SELECT 1 FROM lesson_notes WHERE session_id = $1", [w["priv"]])) == 1
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "   "})).json()["note"] is None
    assert await _db.db.query("SELECT 1 FROM lesson_notes") == []
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "Again"})).json()["note"] == "Again"
    assert (await api.put(f"{base}/note", headers=w["coach"], json={})).json()["note"] is None


async def test_set_level_needs_the_player_on_the_client_list(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    base = f"/v1/coach/sessions/{w['priv']}/players/{maya_id}"
    leveled = await api.put(f"{base}/levels/serve", headers=w["coach"], json={"tier": 4})
    assert leveled.status_code == 200, leveled.text[:300]
    assert next(a for a in leveled.json()["radar"] if a["skill"] == "serve")["tier"] == 4
    [provider] = await _db.db.query(
        "SELECT u.display_name AS name FROM providers p JOIN users u ON u.id = p.user_id WHERE p.id = $1", [w["teacher"]["providerId"]]
    )
    assert next(a for a in leveled.json()["levels"]["axes"] if a["skill"] == "serve")["setBy"] == {"name": provider["name"]}
    await _db.db.query("UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2", [w["teacher"]["providerId"], maya_id])
    assert refusal(await api.put(f"{base}/levels/serve", headers=w["coach"], json={"tier": 5}))[0:2] == (404, "not_found")
    assert len(await _db.db.query("SELECT 1 FROM skill_levels")) == 1


async def test_writes_refuse_strangers_learners_and_unknowns(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    other, _ = await people.coach("Olivia Other")
    sam = await world.player("Sam Okafor")
    eve = await world.player("Eve Stranger")
    maya_id = await people.player_id(w["maya"]["userId"])
    sam_id = await people.player_id(sam["userId"])
    base = f"/v1/coach/sessions/{w['priv']}/players/{maya_id}"
    other_headers = await on_the_phone(other)
    assert refusal(await api.put(f"{base}/skills", headers=other_headers, json={"skills": ["serve"]}))[0:2] == (404, "not_found")
    assert refusal(await api.put(f"{base}/note", headers=other_headers, json={"note": "x"}))[0:2] == (404, "not_found")
    assert refusal(await api.put(f"{base}/levels/serve", headers=other_headers, json={"tier": 3}))[0:2] == (404, "not_found")
    for person in (w["maya"], sam, eve):
        headers = await on_the_phone(person)
        assert refusal(await api.put(f"{base}/note", headers=headers, json={"note": "x"}))[0] == 403
        assert refusal(await api.put(f"{base}/levels/serve", headers=headers, json={"tier": 3}))[0] == 403
        assert refusal(await api.put(f"{base}/skills", headers=headers, json={"skills": ["serve"]}))[0] == 403
    assert refusal(await api.put(f"/v1/coach/sessions/{w['priv']}/players/{sam_id}/note", headers=w["coach"], json={"note": "x"}))[0:2] == (404, "not_found")
    assert refusal(await api.put(f"/v1/coach/sessions/ses_missing/players/{maya_id}/note", headers=w["coach"], json={"note": "x"}))[0:2] == (
        404,
        "not_found",
    )
    assert await _db.db.query("SELECT 1 FROM lesson_notes") == []
    assert await _db.db.query("SELECT 1 FROM skill_levels") == []


async def test_paid_hitting_has_no_progress(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    await people.coach("Hank Hitter")
    [provider] = await _db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Hank Hitter')")
    await _db.db.query("UPDATE providers SET offers_coaching = false, offers_hitting = true, pay_setup_at = now() WHERE id = $1", [provider["id"]])
    hank_actor = await people.teacher("Hank Hitter")
    lesson = await people.session_id(
        (await world.lesson(hank_actor, kind="hitting", title="Hitting", capacity=1, methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    maya_id = await people.player_id(w["maya"]["userId"])
    await people.book(api, w["maya"], lesson, method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [lesson])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1", [lesson])
    hank_headers = await on_the_phone(hank_actor)
    coach_view = await api.get(f"/v1/sessions/{lesson}/players/{maya_id}", headers=hank_headers)
    assert sorted(coach_view.json().keys()) == ["mayEdit", "participant", "progressAvailable", "role", "session"]
    assert (coach_view.json()["role"], coach_view.json()["mayEdit"], coach_view.json()["progressAvailable"]) == ("coach", False, False)
    learner_view = await api.get(f"/v1/sessions/{lesson}/players/{maya_id}", headers=await on_the_phone(w["maya"]))
    assert sorted(learner_view.json().keys()) == ["mayEdit", "participant", "progressAvailable", "role", "session"]
    base = f"/v1/coach/sessions/{lesson}/players/{maya_id}"
    assert refusal(await api.put(f"{base}/skills", headers=hank_headers, json={"skills": ["serve"]}))[0] == 400
    assert refusal(await api.put(f"{base}/skills", headers=hank_headers, json={"skills": ["serve"]}))[2] == "hitting_no_progress"
    assert refusal(await api.put(f"{base}/note", headers=hank_headers, json={"note": "x"}))[2] == "hitting_no_progress"
    assert refusal(await api.put(f"{base}/levels/serve", headers=hank_headers, json={"tier": 2}))[2] == "hitting_no_progress"
