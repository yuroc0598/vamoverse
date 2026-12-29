import json

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as help


async def _past_private(api: httpx.AsyncClient) -> dict:
    teacher, coach = await help.coach()
    maya = await world.player("Maya Chen")
    maya_id = await help.player_id(maya["userId"])
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": code["code"], "playerId": maya_id})
    assert joined.status_code in (200, 201), joined.text[:300]
    lesson = await world.lesson(teacher, kind="private", title="Private", capacity=1, methods=["cash"], priceCents=9000)
    session = await help.session_id(lesson["offering"]["id"])
    await help.book(api, maya, session, method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1 AND status = 'confirmed'", [session])
    return {"teacher": teacher, "coach": coach, "maya": maya, "maya_id": maya_id, "session": session}


async def _learner_rows(api: httpx.AsyncClient, person: dict, player_id: str) -> list:
    seen = await api.get(f"/v1/players/{player_id}/lessons", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()["items"]


async def _coach_rows(api: httpx.AsyncClient, coach: dict, player_id: str) -> list:
    seen = await api.get(f"/v1/coach/clients/{player_id}", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()["history"]


async def test_history_rows_carry_the_focus_wording_and_the_first_note_line(api: httpx.AsyncClient) -> None:
    w = await _past_private(api)
    base = f"/v1/coach/sessions/{w['session']}/players/{w['maya_id']}"
    assert (await api.put(f"{base}/skills", headers=w["coach"], json={"skills": ["serve", "footwork"]})).status_code == 200
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "Great footwork today\nWork on the serve toss before Friday"})).status_code == 200
    detail = await api.get(f"/v1/sessions/{w['session']}/players/{w['maya_id']}", headers=await on_the_phone(w["maya"]))
    assert detail.json()["workedOn"]["text"] == "Serve, Footwork"
    for rows in (await _learner_rows(api, w["maya"], w["maya_id"]), await _coach_rows(api, w["coach"], w["maya_id"])):
        assert [(r["sessionId"], r["hasRecap"], r["workedOnText"], r["recapPreview"]) for r in rows] == [
            (w["session"], True, "Serve, Footwork", "Great footwork today")
        ]


async def test_history_preview_starts_null_survives_a_note_only_and_clears(api: httpx.AsyncClient) -> None:
    w = await _past_private(api)
    base = f"/v1/coach/sessions/{w['session']}/players/{w['maya_id']}"
    assert [(r["hasRecap"], r["workedOnText"], r["recapPreview"]) for r in await _learner_rows(api, w["maya"], w["maya_id"])] == [(False, None, None)]
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "Only a recap"})).status_code == 200
    assert [(r["hasRecap"], r["workedOnText"], r["recapPreview"]) for r in await _coach_rows(api, w["coach"], w["maya_id"])] == [(True, None, "Only a recap")]
    assert (await api.put(f"{base}/note", headers=w["coach"], json={})).status_code == 200
    assert [(r["hasRecap"], r["recapPreview"]) for r in await _coach_rows(api, w["coach"], w["maya_id"])] == [(False, None)]


async def test_history_preview_uses_the_first_real_line_and_caps_a_long_one(api: httpx.AsyncClient) -> None:
    w = await _past_private(api)
    base = f"/v1/coach/sessions/{w['session']}/players/{w['maya_id']}"
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": f"\n  \n{'Long recap line ' * 20}\nsecond"})).status_code == 200
    [row] = await _learner_rows(api, w["maya"], w["maya_id"])
    assert len([*row["recapPreview"]]) <= 80
    assert row["recapPreview"].startswith("Long recap line Long recap line")
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "\n\n  Second real line\nthird"})).status_code == 200
    assert (await _learner_rows(api, w["maya"], w["maya_id"]))[0]["recapPreview"] == "Second real line"


async def test_guardian_sees_a_child_preview_while_private_notes_stay_hidden(api: httpx.AsyncClient) -> None:
    teacher, coach = await help.coach()
    dave = await world.player("Dave Kim")
    [leo] = [k["id"] for k in await help.kids(dave, ("Leo Kim",), "green_ball")]
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(dave), json={"code": code["code"], "playerId": leo})
    assert joined.status_code in (200, 201), joined.text[:300]
    lesson = await world.lesson(teacher, kind="private", title="Private", capacity=1, audience="all", methods=["cash"], priceCents=9000)
    session = await help.session_id(lesson["offering"]["id"])
    await help.book(api, dave, session, playerIds=[leo], method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1 AND status = 'confirmed'", [session])
    assert (await api.put(f"/v1/coach/sessions/{session}/players/{leo}/note", headers=coach, json={"note": "Leo hit the ball cleanly"})).status_code == 200
    assert (await api.patch(f"/v1/coach/clients/{leo}", headers=coach, json={"note": "PRIVATE-STUDENT-NOTE"})).status_code == 204
    assert (await _learner_rows(api, dave, leo))[0]["recapPreview"] == "Leo hit the ball cleanly"
    assert refusal(await api.get(f"/v1/players/{leo}/lessons", headers=await on_the_phone(await world.player("Eve Stranger"))))[0] == 404
    assert "PRIVATE-STUDENT-NOTE" not in json.dumps([await _learner_rows(api, dave, leo), await _coach_rows(api, coach, leo)])


async def test_blocked_pairs_hide_recaps_and_other_coaches_show_null(api: httpx.AsyncClient) -> None:
    w = await _past_private(api)
    base = f"/v1/coach/sessions/{w['session']}/players/{w['maya_id']}"
    assert (await api.put(f"{base}/note", headers=w["coach"], json={"note": "Recap text"})).status_code == 200
    other, other_headers = await help.coach("Olivia Other")
    foreign = await world.lesson(other, kind="private", title="Other private", capacity=1, startTime="09:00", methods=["cash"], priceCents=9000)
    foreign_session = await help.session_id(foreign["offering"]["id"])
    await help.book(api, w["maya"], foreign_session, method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '8 hours', ends_at = now() - interval '7 hours' WHERE id = $1", [foreign_session])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1 AND status = 'confirmed'", [foreign_session])
    assert [r["recapPreview"] for r in await _coach_rows(api, w["coach"], w["maya_id"])] == ["Recap text"]
    assert [r["recapPreview"] for r in await _coach_rows(api, other_headers, w["maya_id"])] == [None]
    for blocker, blocked in ((w["maya"]["userId"], w["teacher"]["userId"]), (w["teacher"]["userId"], w["maya"]["userId"])):
        await _db.db.query("DELETE FROM user_blocks")
        await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [blocker, blocked])
        assert "Recap text" not in json.dumps(await _learner_rows(api, w["maya"], w["maya_id"]))
        assert "Recap text" not in json.dumps(await _coach_rows(api, w["coach"], w["maya_id"]))
    await _db.db.query("DELETE FROM user_blocks")
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [w["teacher"]["providerId"], w["maya"]["userId"]])
    assert "Recap text" not in json.dumps(await _learner_rows(api, w["maya"], w["maya_id"]))


async def test_history_matrix_reads_the_same_texts_across_roles(api: httpx.AsyncClient) -> None:
    teacher, coach = await help.coach()
    await _db.db.query(
        "UPDATE providers SET offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 5000, pay_setup_at = now() WHERE id = $1",
        [teacher["providerId"]],
    )
    maya = await world.player("Maya Chen")
    maya_id = await help.player_id(maya["userId"])
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": code["code"], "playerId": maya_id})
    assert joined.status_code in (200, 201), joined.text[:300]
    priv = await help.session_id(
        (await world.lesson(teacher, kind="private", title="Private", capacity=1, methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    group = await help.session_id(
        (await world.lesson(teacher, kind="group", title="Clinic", capacity=6, audience="all", startTime="17:00", methods=["cash"], priceCents=3000))[
            "offering"
        ]["id"]
    )
    hit = await help.session_id(
        (await world.lesson(teacher, kind="hitting", title="Hit", capacity=1, audience="all", startTime="16:00", methods=["cash"], priceCents=5000))[
            "offering"
        ]["id"]
    )
    await help.book(api, maya, priv, method="cash")
    await help.book(api, maya, group, method="cash")
    await help.book(api, maya, hit, method="cash")
    for sid, hours in ((priv, 3), (group, 5), (hit, 7)):
        await _db.db.query(
            "UPDATE sessions SET starts_at = now() - make_interval(hours => $2), ends_at = now() - make_interval(hours => $2 - 1) WHERE id = $1",
            [sid, hours],
        )
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE status = 'confirmed'")
    priv_base = f"/v1/coach/sessions/{priv}/players/{maya_id}"
    assert (await api.put(f"{priv_base}/skills", headers=coach, json={"skills": ["serve", "footwork"]})).status_code == 200
    assert (await api.put(f"{priv_base}/note", headers=coach, json={"note": "Great footwork today\nWork on the serve toss before Friday"})).status_code == 200
    group_base = f"/v1/coach/sessions/{group}/players/{maya_id}"
    assert (await api.put(f"{group_base}/skills", headers=coach, json={"skills": ["volley"]})).status_code == 200
    assert [(r["kind"], r["workedOnText"], r["recapPreview"]) for r in await _learner_rows(api, maya, maya_id)] == [
        ("private", "Serve, Footwork", "Great footwork today"),
        ("group", "Volley", None),
        ("hitting", None, None),
    ]
    assert [r["recapPreview"] for r in await _coach_rows(api, coach, maya_id)] == ["Great footwork today", None, None]
    assert refusal(await api.get(f"/v1/players/{maya_id}/lessons", headers=await on_the_phone(await world.player("Eve Stranger"))))[0] == 404
    unauthed = await api.get(f"/v1/players/{maya_id}/lessons")
    assert unauthed.status_code == 401, unauthed.text[:200]
