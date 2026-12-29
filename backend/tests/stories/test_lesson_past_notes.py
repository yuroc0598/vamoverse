import json

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def _world(api: httpx.AsyncClient) -> dict:
    teacher, coach = await people.coach()
    other, _ = await people.coach("Olivia Other")
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    dave = await world.player("Dave Kim")
    eve = await world.player("Eve Stranger")
    leo, mia = [k["id"] for k in await people.kids(dave, ("Leo Kim", "Mia Kim"), "green_ball")]
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    for person, pid in ((maya, await people.player_id(maya["userId"])), (sam, await people.player_id(sam["userId"])), (dave, leo), (dave, mia)):
        joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": code["code"], "playerId": pid})
        assert joined.status_code in (200, 201), joined.text[:300]
    priv = await people.session_id(
        (await world.lesson(teacher, kind="private", title="Private", capacity=1, methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    group = await people.session_id(
        (await world.lesson(teacher, kind="group", title="Clinic", capacity=6, audience="all", startTime="19:30", methods=["cash"], priceCents=3000))[
            "offering"
        ]["id"]
    )
    later = await people.session_id(
        (await world.lesson(teacher, kind="private", title="Later", capacity=1, startTime="08:00", methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    await people.book(api, maya, priv, method="cash")
    await people.book(api, maya, group, method="cash")
    await people.book(api, sam, group, method="cash")
    await people.book(api, dave, group, playerIds=[leo], method="cash")
    await people.book(api, maya, later, method="cash")
    for sid in (priv, group):
        await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [sid])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = ANY($1) AND status = 'confirmed'", [[priv, group]])
    noted = await api.patch(f"/v1/coach/clients/{await people.player_id(maya['userId'])}", headers=coach, json={"note": "CANARY-PRIVATE-STUDENT-NOTE"})
    assert noted.status_code == 204, noted.text[:300]
    return {
        "teacher": teacher,
        "coach": coach,
        "other": other,
        "maya": maya,
        "sam": sam,
        "dave": dave,
        "eve": eve,
        "leo": leo,
        "mia": mia,
        "priv": priv,
        "group": group,
        "later": later,
    }


async def _read(api: httpx.AsyncClient, person: dict, session: str, player: str) -> dict:
    seen = await api.get(f"/v1/sessions/{session}/players/{player}", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()


async def test_coach_reads_private_with_levels_and_no_roster(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    view = await _read(api, w["teacher"], w["priv"], maya_id)
    assert sorted(view.keys()) == [
        "levels",
        "mayEdit",
        "note",
        "noteMax",
        "participant",
        "playerTags",
        "progressAvailable",
        "radar",
        "role",
        "session",
        "workedOn",
    ]
    assert (view["role"], view["mayEdit"], view["note"], view["noteMax"], view["playerTags"], view["workedOn"]) == (
        "coach",
        True,
        None,
        2000,
        [],
        {"skills": [], "text": None},
    )
    assert (view["session"]["kind"], view["session"]["title"]) == ("private", "Private")
    assert view["participant"]["attendance"] == "attended"
    assert view["levels"]["canSetLevel"] is True
    assert len(view["radar"]) == len(view["levels"]["axes"])
    assert sorted(view["radar"][0].keys()) == ["label", "skill", "tier", "tierLabel"]
    assert "roster" not in view


async def test_group_roster_is_coach_only_with_guardians(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    sam_id = await people.player_id(w["sam"]["userId"])
    view = await _read(api, w["teacher"], w["group"], maya_id)
    assert sorted(row["name"] for row in view["roster"]) == ["Leo Kim", "Maya Chen", "Sam Okafor"]
    for row in view["roster"]:
        assert sorted(row.keys()) == ["attendance", "bookingId", "guardianName", "name", "payment", "photoUrl", "playerId"]
    by_name = {row["name"]: row for row in view["roster"]}
    assert by_name["Leo Kim"]["guardianName"] == "Dave Kim"
    learner_keys = ["mayEdit", "note", "participant", "progressAvailable", "radar", "role", "session", "workedOn"]
    for person, pid in ((w["maya"], maya_id), (w["sam"], sam_id), (w["dave"], w["leo"])):
        assert sorted((await _read(api, person, w["group"], pid)).keys()) == learner_keys


async def test_upcoming_lesson_is_read_only_until_over(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    view = await _read(api, w["teacher"], w["later"], maya_id)
    assert (view["role"], view["mayEdit"]) == ("coach", False)
    assert "note" not in view and "noteMax" not in view
    assert view["levels"]["canSetLevel"] is False
    base = f"/v1/coach/sessions/{w['later']}/players/{maya_id}"
    coach = await on_the_phone(w["teacher"])
    assert refusal(await api.put(f"{base}/skills", headers=coach, json={"skills": ["serve"]}))[1:3] == ("conflict", "lesson_not_completed")
    assert refusal(await api.put(f"{base}/note", headers=coach, json={"note": "Hello"}))[1:3] == ("conflict", "lesson_not_completed")
    assert refusal(await api.put(f"{base}/levels/serve", headers=coach, json={"tier": 3}))[1:3] == ("conflict", "lesson_not_completed")
    assert await _db.db.query("SELECT 1 FROM lesson_notes") == []
    assert await _db.db.query("SELECT 1 FROM skill_levels") == []


async def test_learner_sees_own_note_radar_and_nothing_coach_only(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    coach = await on_the_phone(w["teacher"])
    base = f"/v1/coach/sessions/{w['priv']}/players/{maya_id}"
    assert (await api.put(f"{base}/note", headers=coach, json={"note": "Great topspin today."})).status_code == 200
    assert (await api.put(f"{base}/levels/serve", headers=coach, json={"tier": 4})).status_code == 200
    mine = await _read(api, w["maya"], w["priv"], maya_id)
    assert sorted(mine.keys()) == ["mayEdit", "note", "participant", "progressAvailable", "radar", "role", "session", "workedOn"]
    assert (mine["role"], mine["mayEdit"], mine["note"]) == ("learner", False, "Great topspin today.")
    assert next(a for a in mine["radar"] if a["skill"] == "serve")["tier"] == 4
    text = json.dumps(mine)
    for absent in ("noteMax", "levels", "playerTags", "roster", "setBy", "setAt", "setByText", "canSetLevel", "CANARY-PRIVATE-STUDENT-NOTE"):
        assert absent not in text
    kid = await _read(api, w["dave"], w["group"], w["leo"])
    assert (kid["role"], kid["participant"]["name"]) == ("learner", "Leo Kim")


async def test_each_learner_sees_only_their_own_note(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    sam_id = await people.player_id(w["sam"]["userId"])
    coach = await on_the_phone(w["teacher"])
    base = f"/v1/coach/sessions/{w['group']}/players"
    assert (await api.put(f"{base}/{maya_id}/note", headers=coach, json={"note": "Maya-only recap"})).status_code == 200
    assert (await api.put(f"{base}/{sam_id}/note", headers=coach, json={"note": "Sam-only recap"})).status_code == 200
    sam = await _read(api, w["sam"], w["group"], sam_id)
    assert sam["note"] == "Sam-only recap"
    assert "Maya" not in json.dumps(sam) and "Leo" not in json.dumps(sam)
    assert (await _read(api, w["maya"], w["group"], maya_id))["note"] == "Maya-only recap"
    assert (await _read(api, w["dave"], w["group"], w["leo"]))["note"] is None
    for person, pid in ((w["sam"], maya_id), (w["maya"], sam_id)):
        missing = await api.get(f"/v1/sessions/{w['group']}/players/{pid}", headers=await on_the_phone(person))
        assert (missing.status_code, missing.json()["error"]["code"]) == (404, "not_found")


async def test_lesson_read_answers_one_404_for_everyone_and_everything_missing(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])

    async def missing(person: dict, session: str, player: str) -> None:
        seen = await api.get(f"/v1/sessions/{session}/players/{player}", headers=await on_the_phone(person))
        assert (seen.status_code, seen.json()["error"]["code"]) == (404, "not_found"), seen.text[:200]

    await missing(w["eve"], w["priv"], maya_id)
    await missing(w["other"], w["priv"], maya_id)
    await missing(w["dave"], w["group"], w["mia"])
    await missing(w["dave"], w["priv"], maya_id)
    await missing(w["teacher"], w["priv"], "ply_missing")
    await missing(w["teacher"], "ses_missing", maya_id)
    await _db.db.query("UPDATE players SET guardian_user_id = $2 WHERE id = $1", [w["leo"], w["eve"]["userId"]])
    await missing(w["dave"], w["group"], w["leo"])
    await _db.db.query("UPDATE players SET guardian_user_id = $2 WHERE id = $1", [w["leo"], w["dave"]["userId"]])
    assert (await _read(api, w["dave"], w["group"], w["leo"]))["role"] == "learner"
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [w["teacher"]["providerId"], w["maya"]["userId"]])
    await missing(w["maya"], w["priv"], maya_id)
    await missing(w["teacher"], w["priv"], maya_id)
    await _db.db.query("DELETE FROM provider_blocks")
    await _db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [w["leo"]])
    await missing(w["dave"], w["group"], w["leo"])
    await missing(w["teacher"], w["group"], w["leo"])
    await _db.db.query("UPDATE players SET removed_at = NULL WHERE id = $1", [w["leo"]])
    assert (await _read(api, w["dave"], w["group"], w["leo"]))["role"] == "learner"
    await _db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [w["priv"]])
    await missing(w["maya"], w["priv"], maya_id)
    await missing(w["teacher"], w["priv"], maya_id)


async def test_private_client_note_never_reaches_the_recap(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_id = await people.player_id(w["maya"]["userId"])
    coach = await on_the_phone(w["teacher"])

    async def shapes() -> str:
        return json.dumps(
            [
                await _read(api, w["teacher"], w["priv"], maya_id),
                await _read(api, w["maya"], w["priv"], maya_id),
                await _read(api, w["teacher"], w["group"], maya_id),
                await _read(api, w["maya"], w["group"], maya_id),
            ]
        )

    assert "CANARY-PRIVATE-STUDENT-NOTE" not in await shapes()
    base = f"/v1/coach/sessions/{w['priv']}/players/{maya_id}"
    assert (await api.put(f"{base}/note", headers=coach, json={"note": "Recap text"})).status_code == 200
    assert (await api.put(f"{base}/skills", headers=coach, json={"skills": ["serve"]})).status_code == 200
    assert (await api.put(f"{base}/levels/serve", headers=coach, json={"tier": 2})).status_code == 200
    assert "CANARY-PRIVATE-STUDENT-NOTE" not in await shapes()
    [client] = await _db.db.query("SELECT notes FROM clients WHERE provider_id = $1 AND player_id = $2", [w["teacher"]["providerId"], maya_id])
    [recap] = await _db.db.query("SELECT note FROM lesson_notes")
    assert (client["notes"], recap["note"]) == ("CANARY-PRIVATE-STUDENT-NOTE", "Recap text")
    assert (await api.put(f"{base}/note", headers=coach, json={})).status_code == 200
    [client] = await _db.db.query("SELECT notes FROM clients WHERE provider_id = $1 AND player_id = $2", [w["teacher"]["providerId"], maya_id])
    assert client["notes"] == "CANARY-PRIVATE-STUDENT-NOTE"
