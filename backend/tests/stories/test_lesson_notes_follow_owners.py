import json

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import delete_account, on_the_phone
from tests.stories import people


async def _world(api: httpx.AsyncClient) -> dict:
    teacher, coach = await people.coach()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    dave = await world.player("Dave Kim")
    [leo] = [k["id"] for k in await people.kids(dave, ("Leo Kim",), "green_ball")]
    maya_id = await people.player_id(maya["userId"])
    sam_id = await people.player_id(sam["userId"])
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    for person, pid in ((maya, maya_id), (sam, sam_id), (dave, leo)):
        joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": code["code"], "playerId": pid})
        assert joined.status_code in (200, 201), joined.text[:300]
    priv = await people.session_id(
        (await world.lesson(teacher, kind="private", title="Private", capacity=1, methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    group = await people.session_id(
        (await world.lesson(teacher, kind="group", title="Clinic", capacity=6, audience="all", methods=["cash"], priceCents=3000))["offering"]["id"]
    )
    await people.book(api, maya, priv, method="cash")
    await people.book(api, maya, group, method="cash")
    await people.book(api, sam, group, method="cash")
    await people.book(api, dave, group, playerIds=[leo], method="cash")
    for sid in (priv, group):
        await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [sid])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = ANY($1) AND status = 'confirmed'", [[priv, group]])
    for sid, pid in ((priv, maya_id), (group, maya_id), (group, sam_id)):
        saved = await api.put(f"/v1/coach/sessions/{sid}/players/{pid}/note", headers=coach, json={"note": "n"})
        assert saved.status_code == 200, saved.text[:300]
    return {"teacher": teacher, "coach": coach, "maya": maya, "sam": sam, "dave": dave, "leo": leo, "priv": priv, "group": group}


async def test_recap_goes_with_its_lesson_player_and_coach(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    sam_id = await people.player_id(w["sam"]["userId"])
    assert len(await _db.db.query("SELECT 1 FROM lesson_notes")) == 3
    await _db.db.query("DELETE FROM bookings WHERE session_id = $1 AND player_id = $2", [w["group"], sam_id])
    await _db.db.query("DELETE FROM players WHERE id = $1", [sam_id])
    assert len(await _db.db.query("SELECT 1 FROM lesson_notes")) == 2
    await _db.db.query("DELETE FROM bookings WHERE session_id = $1", [w["priv"]])
    await _db.db.query("DELETE FROM sessions WHERE id = $1", [w["priv"]])
    assert len(await _db.db.query("SELECT 1 FROM lesson_notes")) == 1
    await _db.db.query("DELETE FROM sessions WHERE id NOT IN ($1, $2)", [w["priv"], w["group"]])
    remaining = await _db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status IN ('confirmed', 'attended')", [w["group"]])
    for row in remaining:
        marked = await api.post(f"/v1/coach/bookings/{row['id']}/mark-paid", headers=w["coach"], json={"method": "cash"})
        assert marked.status_code == 200, marked.text[:300]
    gone = await delete_account(api, await on_the_phone(w["teacher"]))
    assert gone.status_code == 200, gone.text[:300]
    [still] = await _db.db.query("SELECT count(*)::int AS n FROM lesson_notes WHERE provider_id = $1", [w["teacher"]["providerId"]])
    assert still["n"] == 0


async def test_roster_photos_follow_avatar_settings(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    dave, leo = w["dave"], w["leo"]
    await _db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1", [w["maya"]["userId"]])
    await _db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_sam' WHERE id = $1", [w["sam"]["userId"]])
    await _db.db.query("UPDATE players SET avatar_url = '/api/photos/pho_leo' WHERE id = $1", [leo])
    maya_id = await people.player_id(w["maya"]["userId"])
    coach_view = await api.get(f"/v1/sessions/{w['group']}/players/{maya_id}", headers=await on_the_phone(w["teacher"]))
    assert coach_view.status_code == 200, coach_view.text[:300]
    body = coach_view.json()
    assert body["participant"]["photoUrl"] == "/api/photos/pho_maya"
    by_id = {row["playerId"]: row["photoUrl"] for row in body["roster"]}
    sam_id = await people.player_id(w["sam"]["userId"])
    assert (by_id[maya_id], by_id[sam_id], by_id[leo]) == ("/api/photos/pho_maya", "/api/photos/pho_sam", "/api/photos/pho_leo")
    dave_view = await api.get(f"/v1/sessions/{w['group']}/players/{leo}", headers=await on_the_phone(dave))
    assert dave_view.json()["participant"]["photoUrl"] == "/api/photos/pho_leo"
    assert "roster" not in dave_view.json()


async def test_blocked_participant_leaves_the_coach_roster(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    sam_id = await people.player_id(w["sam"]["userId"])
    await _db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_sam' WHERE id = $1", [w["sam"]["userId"]])
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w["teacher"]["userId"], w["sam"]["userId"]])
    coach_view = await api.get(f"/v1/sessions/{w['group']}/players/{maya_id}", headers=await on_the_phone(w["teacher"]))
    assert coach_view.status_code == 200, coach_view.text[:300]
    assert sam_id not in [row["playerId"] for row in coach_view.json()["roster"]]
    assert "pho_sam" not in json.dumps(coach_view.json()["roster"])
