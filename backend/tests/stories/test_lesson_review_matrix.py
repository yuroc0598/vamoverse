import asyncio
import json
import re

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
    [leo] = [k["id"] for k in await people.kids(dave, ("Leo Kim",), "green_ball")]
    other_id = await people.player_id(other["userId"])
    maya_id = await people.player_id(maya["userId"])
    sam_id = await people.player_id(sam["userId"])
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    for person, pid in ((maya, maya_id), (sam, sam_id), (dave, leo), (other, other_id)):
        joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": code["code"], "playerId": pid})
        assert joined.status_code in (200, 201), joined.text[:300]
    await _db.db.query("UPDATE players SET ntrp = 4.0 WHERE id = $1", [other_id])
    priv = await people.session_id(
        (await world.lesson(teacher, kind="private", title="Private", capacity=1, methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    group = await people.session_id(
        (await world.lesson(teacher, kind="group", title="Clinic", capacity=6, audience="all", methods=["cash"], priceCents=3000, startDate=world.in_days(3)))[
            "offering"
        ]["id"]
    )
    later = await people.session_id(
        (await world.lesson(teacher, kind="private", title="Later", capacity=1, methods=["cash"], priceCents=9000, startDate=world.in_days(4)))["offering"][
            "id"
        ]
    )
    bookings: dict[str, str] = {}
    bookings["maya_priv"] = (await people.book(api, maya, priv, method="cash"))["booking"]["id"]
    bookings["maya"] = (await people.book(api, maya, group, method="cash"))["booking"]["id"]
    bookings["sam"] = (await people.book(api, sam, group, method="cash"))["booking"]["id"]
    bookings["leo"] = (await people.book(api, dave, group, playerIds=[leo], method="cash"))["booking"]["id"]
    bookings["other"] = (await people.book(api, other, group, method="cash"))["booking"]["id"]
    bookings["later"] = (await people.book(api, maya, later, method="cash"))["booking"]["id"]
    for sid in (priv, group):
        await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [sid])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = ANY($1) AND status = 'confirmed'", [[priv, group]])
    return {
        "teacher": teacher,
        "coach": coach,
        "other": other,
        "maya": maya,
        "sam": sam,
        "dave": dave,
        "eve": eve,
        "leo": leo,
        "maya_id": maya_id,
        "sam_id": sam_id,
        "other_id": other_id,
        "priv": priv,
        "group": group,
        "later": later,
        "bookings": bookings,
    }


async def _read(api: httpx.AsyncClient, person: dict, session: str, player: str) -> httpx.Response:
    return await api.get(f"/v1/sessions/{session}/players/{player}", headers=await on_the_phone(person))


async def test_key_sets_are_exact_for_every_actor_and_state(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    saved = await api.put(f"/v1/coach/sessions/{w['priv']}/players/{w['maya_id']}/note", headers=w["coach"], json={"note": "recap"})
    assert saved.status_code == 200, saved.text[:300]
    assert sorted((await _read(api, w["teacher"], w["priv"], w["maya_id"])).json().keys()) == [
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
    assert sorted((await _read(api, w["teacher"], w["later"], w["maya_id"])).json().keys()) == [
        "levels",
        "mayEdit",
        "participant",
        "playerTags",
        "progressAvailable",
        "radar",
        "role",
        "session",
        "workedOn",
    ]
    learner_keys = ["mayEdit", "note", "participant", "progressAvailable", "radar", "role", "session", "workedOn"]
    for person, session, pid in (
        (w["maya"], w["priv"], w["maya_id"]),
        (w["maya"], w["later"], w["maya_id"]),
        (w["dave"], w["group"], w["leo"]),
        (w["sam"], w["group"], w["sam_id"]),
    ):
        view = (await _read(api, person, session, pid)).json()
        assert sorted(view.keys()) == learner_keys
        assert (view["role"], view["mayEdit"]) == ("learner", False)
        text = json.dumps(view)
        for absent in ("noteMax", "levels", "playerTags", "roster", "setBy", "setAt", "setByName", "providerId", "priceCents"):
            assert f'"{absent}"' not in text
    assert sorted((await _read(api, w["teacher"], w["group"], w["sam_id"])).json().keys()) == [
        "levels",
        "mayEdit",
        "note",
        "noteMax",
        "participant",
        "playerTags",
        "progressAvailable",
        "radar",
        "role",
        "roster",
        "session",
        "workedOn",
    ]


async def test_provider_as_learner_reads_only_and_writes_nothing(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    mine = (await _read(api, w["other"], w["group"], w["other_id"])).json()
    assert sorted(mine.keys()) == ["mayEdit", "note", "participant", "progressAvailable", "radar", "role", "session", "workedOn"]
    assert (mine["role"], mine["mayEdit"]) == ("learner", False)
    other = await on_the_phone(w["other"])
    base = f"/v1/coach/sessions/{w['group']}/players/{w['other_id']}"
    assert refusal(await api.put(f"{base}/note", headers=other, json={"note": "self-written"}))[0:2] == (404, "not_found")
    assert refusal(await api.put(f"{base}/levels/serve", headers=other, json={"tier": 5}))[0:2] == (404, "not_found")
    assert refusal(await api.put(f"{base}/skills", headers=other, json={"skills": ["serve"]}))[0:2] == (404, "not_found")
    assert refusal(await _read(api, w["other"], w["group"], w["maya_id"]))[0:2] == (404, "not_found")
    assert refusal(await _read(api, w["other"], w["priv"], w["maya_id"]))[0:2] == (404, "not_found")
    assert await _db.db.query("SELECT 1 FROM lesson_notes") == []
    assert await _db.db.query("SELECT 1 FROM skill_levels") == []


async def test_only_live_booking_states_have_a_lesson(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = await on_the_phone(w["teacher"])
    base = f"/v1/coach/sessions/{w['group']}/players/{w['sam_id']}"
    for status in ("attended", "confirmed", "no_show"):
        await _db.db.query("UPDATE bookings SET status = $2 WHERE id = $1", [w["bookings"]["sam"], status])
        assert (await _read(api, w["sam"], w["group"], w["sam_id"])).json()["role"] == "learner"
        assert (await _read(api, w["teacher"], w["group"], w["sam_id"])).json()["role"] == "coach"
        assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": f"n-{status}"})).status_code == 200
    for status in ("cancelled", "waitlisted", "invited", "requested"):
        await _db.db.query("UPDATE bookings SET status = $2 WHERE id = $1", [w["bookings"]["sam"], status])
        assert refusal(await _read(api, w["sam"], w["group"], w["sam_id"]))[0:2] == (404, "not_found")
        assert refusal(await _read(api, w["teacher"], w["group"], w["sam_id"]))[0:2] == (404, "not_found")
        assert refusal(await api.put(f"{base}/note", headers=w["coach"], json={"note": "x"}))[0:2] == (404, "not_found")
        assert refusal(await api.put(f"{base}/levels/serve", headers=coach, json={"tier": 2}))[0:2] == (404, "not_found")
        assert refusal(await api.put(f"{base}/skills", headers=coach, json={"skills": ["serve"]}))[0:2] == (404, "not_found")


async def test_roster_skips_removed_cancelled_and_outsiders(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = w["coach"]

    async def names() -> list[str]:
        seen = await api.get(f"/v1/sessions/{w['group']}/players/{w['maya_id']}", headers=coach)
        return sorted(row["name"] for row in seen.json()["roster"])

    assert await names() == ["Leo Kim", "Maya Chen", "Olivia Other", "Sam Okafor"]
    await _db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [w["leo"]])
    await _db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [w["bookings"]["sam"]])
    assert await names() == ["Maya Chen", "Olivia Other"]
    await _db.db.query("UPDATE players SET removed_at = NULL WHERE id = $1", [w["leo"]])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE id = $1", [w["bookings"]["sam"]])


async def test_guardian_handoff_moves_history_to_the_current_guardian(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (await _read(api, w["dave"], w["group"], w["leo"])).json()["role"] == "learner"
    await _db.db.query("UPDATE players SET guardian_user_id = $2 WHERE id = $1", [w["leo"], w["eve"]["userId"]])
    assert refusal(await _read(api, w["dave"], w["group"], w["leo"]))[0:2] == (404, "not_found")
    assert refusal(await api.get(f"/v1/players/{w['leo']}/lessons", headers=await on_the_phone(w["dave"])))[0:2] == (404, "not_found")
    assert (await _read(api, w["eve"], w["group"], w["leo"])).json()["role"] == "learner"
    eve_history = await api.get(f"/v1/players/{w['leo']}/lessons", headers=await on_the_phone(w["eve"]))
    assert [row["sessionId"] for row in eve_history.json()["items"]] == [w["group"]]


async def test_removed_player_loses_page_history_and_all_routes(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = w["coach"]
    saved = await api.put(f"/v1/coach/sessions/{w['group']}/players/{w['leo']}/note", headers=coach, json={"note": "LEO-RECAP"})
    assert saved.status_code == 200, saved.text[:300]
    page = await api.get(f"/v1/coach/clients/{w['leo']}", headers=coach)
    assert [row["sessionId"] for row in page.json()["history"]] == [w["group"]]
    await _db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [w["leo"]])
    after = await api.get(f"/v1/coach/clients/{w['leo']}", headers=coach)
    assert after.status_code == 404 or after.json()["history"] == []
    if after.status_code == 200:
        assert "LEO-RECAP" not in json.dumps(after.json())
    base = (w["group"], w["leo"])
    assert refusal(await _read(api, w["teacher"], *base))[0:2] == (404, "not_found")
    assert refusal(await _read(api, w["dave"], *base))[0:2] == (404, "not_found")
    assert refusal(await api.get(f"/v1/players/{w['leo']}/lessons", headers=await on_the_phone(w["dave"])))[0:2] == (404, "not_found")
    assert refusal(await api.put(f"/v1/coach/sessions/{w['group']}/players/{w['leo']}/note", headers=coach, json={"note": "later"}))[0:2] == (404, "not_found")
    assert refusal(await api.put(f"/v1/coach/sessions/{w['group']}/players/{w['leo']}/levels/serve", headers=coach, json={"tier": 3}))[0:2] == (
        404,
        "not_found",
    )
    assert refusal(await api.put(f"/v1/coach/sessions/{w['group']}/players/{w['leo']}/skills", headers=coach, json={"skills": ["serve"]}))[0:2] == (
        404,
        "not_found",
    )


async def test_unchanged_note_keeps_its_timestamp(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    base = f"/v1/coach/sessions/{w['priv']}/players/{w['maya_id']}"
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "same text"})).status_code == 200
    await _db.db.query("UPDATE lesson_notes SET updated_at = now() - interval '1 hour' WHERE session_id = $1", [w["priv"]])
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "same text"})).status_code == 200
    [row] = await _db.db.query("SELECT updated_at FROM lesson_notes WHERE session_id = $1", [w["priv"]])
    assert (world.now_utc() - row["updated_at"]).total_seconds() > 3000
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "new text"})).status_code == 200
    [row] = await _db.db.query("SELECT updated_at FROM lesson_notes WHERE session_id = $1", [w["priv"]])
    assert (world.now_utc() - row["updated_at"]).total_seconds() < 300


async def test_long_first_line_preview_is_capped_with_ellipsis(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    long = f"{'x' * 100} TAIL-OF-LONG-NOTE"
    saved = await api.put(f"/v1/coach/sessions/{w['priv']}/players/{w['maya_id']}/note", headers=w["coach"], json={"note": f"{long}\nSECOND-LINE-OF-LONG"})
    assert saved.status_code == 200, saved.text[:300]
    maya = await api.get(f"/v1/players/{w['maya_id']}/lessons", headers=await on_the_phone(w["maya"]))
    coach = await api.get(f"/v1/coach/clients/{w['maya_id']}", headers=w["coach"])
    for rows in (maya.json()["items"], coach.json()["history"]):
        preview = next(row for row in rows if row["sessionId"] == w["priv"])["recapPreview"]
        assert len([*preview]) <= 80
        assert preview.endswith("…")
        text = json.dumps(rows)
        assert "TAIL-OF-LONG-NOTE" not in text
        assert "SECOND-LINE-OF-LONG" not in text


async def test_concurrent_first_saves_leave_one_row(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    base = f"/v1/coach/sessions/{w['priv']}/players/{w['maya_id']}/note"
    results = await asyncio.gather(*[api.put(base, headers=w["coach"], json={"note": f"text {i}"}) for i in range(6)], return_exceptions=True)
    assert [r for r in results if isinstance(r, Exception)] == []
    assert all(r.status_code == 200 for r in results if not isinstance(r, Exception))
    rows = await _db.db.query("SELECT note FROM lesson_notes WHERE session_id = $1", [w["priv"]])
    assert len(rows) == 1
    assert rows[0]["note"] in [f"text {i}" for i in range(6)]


async def test_concurrent_save_and_clear_stays_consistent(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    base = f"/v1/coach/sessions/{w['priv']}/players/{w['maya_id']}/note"
    for round in range(4):
        results = await asyncio.gather(
            api.put(base, headers=w["coach"], json={"note": f"kept {round}"}),
            api.put(base, headers=w["coach"], json={}),
            api.put(base, headers=w["coach"], json={"note": f"kept {round}"}),
            return_exceptions=True,
        )
        assert [r for r in results if isinstance(r, Exception)] == []
        rows = await _db.db.query("SELECT note FROM lesson_notes WHERE session_id = $1", [w["priv"]])
        assert len(rows) <= 1
        if rows:
            assert rows[0]["note"] == f"kept {round}"


async def test_coach_thread_block_expires_the_waitlisted_sibling(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    dave = await world.player("Dave Kim")
    [leo, noah] = [k["id"] for k in await people.kids(dave, ("Leo Kim", "Noah Kim"), "green_ball")]
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    for pid in (leo, noah):
        joined = await api.post("/v1/me/coaches", headers=await on_the_phone(dave), json={"code": code["code"], "playerId": pid})
        assert joined.status_code in (200, 201), joined.text[:300]
    session = await people.session_id(
        (await world.lesson(teacher, kind="group", title="Juniors", capacity=1, audience="all", methods=["cash"], priceCents=3000))["offering"]["id"]
    )
    await people.book(api, dave, session, playerIds=[leo], method="cash")
    await people.book(api, dave, session, playerIds=[noah], method="cash")
    before = await _db.db.query("SELECT player_id, status FROM bookings WHERE session_id = $1 ORDER BY player_id", [session])
    assert {row["player_id"]: row["status"] for row in before} == {leo: "confirmed", noah: "waitlisted"}
    opened = await api.post("/v1/threads", headers=await on_the_phone(teacher), json={"userId": dave["userId"]})
    assert opened.status_code in (200, 201), opened.text[:300]
    blocked = await api.put(f"/v1/threads/{opened.json()['threadId']}/block", headers=await on_the_phone(teacher), json={})
    assert blocked.status_code == 204, blocked.text[:300]
    after = await _db.db.query("SELECT player_id, status FROM bookings WHERE session_id = $1 ORDER BY player_id", [session])
    assert {row["player_id"]: row["status"] for row in after} == {leo: "confirmed", noah: "expired"}
    assert len(await _db.db.query("SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [teacher["providerId"], dave["userId"]])) == 1


async def test_mixed_writes_reads_and_attendance_settle_cleanly(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    base = f"/v1/coach/sessions/{w['group']}/players/{w['sam_id']}"
    [booking] = await _db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [w["group"], w["sam_id"]])

    async def note(i: int) -> httpx.Response:
        return await api.put(f"{base}/note", headers=w["coach"], json={"note": f"n{i}"})

    async def level(i: int) -> httpx.Response:
        return await api.put(f"{base}/levels/serve", headers=w["coach"], json={"tier": (i % 5) + 1})

    async def worked(i: int) -> httpx.Response:
        return await api.put(f"{base}/skills", headers=w["coach"], json={"skills": ["serve"] if i % 2 else ["forehand", "footwork"]})

    async def read() -> httpx.Response:
        return await api.get(f"/v1/sessions/{w['group']}/players/{w['sam_id']}", headers=await on_the_phone(w["sam"]))

    async def attend(i: int) -> httpx.Response:
        return await api.put(f"/v1/coach/bookings/{booking['id']}/attendance", headers=w["coach"], json={"outcome": "attended" if i % 2 else "no_show"})

    jobs = []
    for i in range(6):
        jobs += [note(i), level(i), worked(i), read(), attend(i)]
    settled = await asyncio.gather(*jobs, return_exceptions=True)
    bad = [str(r.text[:120]) if isinstance(r, httpx.Response) and r.status_code >= 500 else "" for r in settled]
    assert [b for b in bad if re.search("deadlock|40P01|serialization|40001", b)] == []
    assert all(isinstance(r, httpx.Response) and r.status_code < 500 for r in settled)
    view = await api.get(f"/v1/sessions/{w['group']}/players/{w['sam_id']}", headers=w["coach"])
    assert view.json()["participant"]["attendance"] in ("attended", "no_show")
    [focus] = await _db.db.query("SELECT array_agg(skill ORDER BY skill) AS skills FROM session_focus WHERE session_id = $1", [w["group"]])
    assert (focus["skills"] or []) in (["serve"], ["footwork", "forehand"])
