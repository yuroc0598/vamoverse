import json

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _world(api: httpx.AsyncClient) -> dict:
    teacher, coach = await people.coach()
    other, _ = await people.coach("Olivia Other")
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
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [priv])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '5 hours', ends_at = now() - interval '4 hours' WHERE id = $1", [group])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = ANY($1) AND status = 'confirmed'", [[priv, group]])
    later = await people.session_id(
        (await world.lesson(teacher, kind="private", title="Later", capacity=1, methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    await people.book(api, maya, later, method="cash")
    foreign = await people.session_id(
        (await world.lesson(other, kind="private", title="Olivia private", capacity=1, startTime="17:00", methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    await people.book(api, maya, foreign, method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '8 hours', ends_at = now() - interval '7 hours' WHERE id = $1", [foreign])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1", [foreign])
    return {
        "teacher": teacher,
        "coach": coach,
        "other": other,
        "maya": maya,
        "sam": sam,
        "dave": dave,
        "leo": leo,
        "maya_id": maya_id,
        "priv": priv,
        "group": group,
        "later": later,
        "foreign": foreign,
    }


async def test_coach_sees_own_completed_lessons_newest_first(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    page = await api.get(f"/v1/coach/clients/{w['maya_id']}", headers=w["coach"])
    assert page.status_code == 200, page.text[:300]
    rows = page.json()["history"]
    assert [row["sessionId"] for row in rows] == [w["priv"], w["group"]]
    for row in rows:
        assert sorted(row.keys()) == [
            "dateText",
            "hasRecap",
            "kind",
            "paymentText",
            "photoUrl",
            "playerId",
            "recapPreview",
            "sessionId",
            "timeText",
            "title",
            "weekdayText",
            "workedOnText",
        ]
    assert rows[0]["title"] == "Private" and rows[0]["kind"] == "private" and rows[0]["hasRecap"] is False
    rest = page.json()
    for key in ("lessons", "camps", "comingUp", "notPaid", "paid", "threadTarget"):
        assert key in rest
    noted = await api.put(f"/v1/coach/sessions/{w['priv']}/players/{w['maya_id']}/note", headers=w["coach"], json={"note": "recap-body-7731"})
    assert noted.status_code == 200, noted.text[:300]
    again = await api.get(f"/v1/coach/clients/{w['maya_id']}", headers=w["coach"])
    assert (again.json()["history"][0]["hasRecap"], again.json()["history"][0]["recapPreview"]) == (True, "recap-body-7731")
    multi = await api.put(
        f"/v1/coach/sessions/{w['priv']}/players/{w['maya_id']}/note", headers=w["coach"], json={"note": "recap-first-line\nrecap-second-line-7731"}
    )
    assert multi.status_code == 200, multi.text[:300]
    third = await api.get(f"/v1/coach/clients/{w['maya_id']}", headers=w["coach"])
    assert third.json()["history"][0]["recapPreview"] == "recap-first-line"
    assert "recap-second-line-7731" not in json.dumps(third.json())
    await _db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [w["group"]])
    last = await api.get(f"/v1/coach/clients/{w['maya_id']}", headers=w["coach"])
    assert [row["sessionId"] for row in last.json()["history"]] == [w["priv"]]


async def test_learner_sees_own_lessons_across_coaches(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    mine = await api.get(f"/v1/players/{w['maya_id']}/lessons", headers=await on_the_phone(w["maya"]))
    assert [row["sessionId"] for row in mine.json()["items"]] == [w["priv"], w["group"], w["foreign"]]
    leo = await api.get(f"/v1/players/{w['leo']}/lessons", headers=await on_the_phone(w["dave"]))
    assert [(row["sessionId"], row["playerId"], row["hasRecap"]) for row in leo.json()["items"]] == [(w["group"], w["leo"], False)]
    sam = await api.get(f"/v1/players/{await people.player_id(w['sam']['userId'])}/lessons", headers=await on_the_phone(w["sam"]))
    assert [row["sessionId"] for row in sam.json()["items"]] == [w["group"]]
    assert "Maya" not in json.dumps(sam.json()) and "Leo" not in json.dumps(sam.json())
    others = [(w["dave"], w["maya_id"]), (w["maya"], "ply_missing")]
    for person, pid in others:
        missing = await api.get(f"/v1/players/{pid}/lessons", headers=await on_the_phone(person))
        assert missing.status_code == 404, missing.text[:200]
    eve = await world.player("Eve Stranger")
    denied = await api.get(f"/v1/players/{w['maya_id']}/lessons", headers=await on_the_phone(eve))
    assert denied.status_code == 404, denied.text[:200]
    blocked = await api.get(f"/v1/players/{w['maya_id']}/lessons", headers=await on_the_phone(w["other"]))
    assert blocked.status_code == 404, blocked.text[:200]
    await _db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [w["leo"]])
    gone = await api.get(f"/v1/players/{w['leo']}/lessons", headers=await on_the_phone(w["dave"]))
    assert gone.status_code == 404, gone.text[:200]
    await _db.db.query("UPDATE players SET removed_at = NULL WHERE id = $1", [w["leo"]])
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [w["teacher"]["providerId"], w["maya"]["userId"]])
    only_foreign = await api.get(f"/v1/players/{w['maya_id']}/lessons", headers=await on_the_phone(w["maya"]))
    assert [row["sessionId"] for row in only_foreign.json()["items"]] == [w["foreign"]]
    await _db.db.query("DELETE FROM provider_blocks")


async def test_hitting_lesson_lists_without_recap(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    await people.coach("Hank Hitter")
    [provider] = await _db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Hank Hitter')")
    await _db.db.query("UPDATE providers SET offers_coaching = false, offers_hitting = true, pay_setup_at = now() WHERE id = $1", [provider["id"]])
    hank_actor = await people.teacher("Hank Hitter")
    lesson = await people.session_id(
        (await world.lesson(hank_actor, kind="hitting", title="Hitting", capacity=1, methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    await people.book(api, w["maya"], lesson, method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [lesson])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1", [lesson])
    rows = (await api.get(f"/v1/players/{w['maya_id']}/lessons", headers=await on_the_phone(w["maya"]))).json()["items"]
    assert next(row for row in rows if row["sessionId"] == lesson)["kind"] == "hitting"
    assert next(row for row in rows if row["sessionId"] == lesson)["hasRecap"] is False
