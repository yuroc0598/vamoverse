import httpx

from app.core import db as _db
from app.domains.chat.service.members import member_taps
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _world(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    maya = await world.player("Maya Chen")
    dana = await world.player("Dana Cruz")
    pat = await world.player("Pat Parent")
    for person in (maya, dana, pat):
        await _db.db.query("UPDATE users SET find_visibility = 'everyone' WHERE id = $1", [person["userId"]])
    [kid] = await help.kids(dana, ("Leo Cruz",))
    lesson = await world.lesson(teacher, title="Clinic", capacity=10, priceCents=0, audience="all")
    session = await help.session_id(lesson["offering"]["id"])
    await help.book(api, maya, session)
    await help.book(api, dana, session, playerIds=[kid["id"]])
    await help.book(api, pat, session)
    tid = (await api.post("/v1/threads", headers=coach, json={"offeringId": lesson["offering"]["id"]})).json()["threadId"]
    maya_id = await help.player_id(maya["userId"])
    await _db.db.query(
        "UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id IN (SELECT id FROM players WHERE user_id = $2)",
        [teacher["providerId"], pat["userId"]],
    )
    return {"teacher": teacher, "coach": coach, "maya": maya, "dana": dana, "pat": pat, "kid": kid, "thread": tid, "maya_id": maya_id}


async def _details(api: httpx.AsyncClient, headers, thread_id: str) -> list:
    seen = await api.get(f"/v1/threads/{thread_id}/details", headers=headers)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()["members"]


async def test_coach_gets_student_tap_for_active_client(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    members = await _details(api, w["coach"], w["thread"])
    maya = next(m for m in members if m["label"] == "Maya Chen")
    assert maya["profile"] == {"type": "person", "playerId": w["maya_id"]}
    assert maya["tap"] == {"kind": "student", "playerId": w["maya_id"]}
    listed = await api.get(f"/v1/threads/{w['thread']}/members", headers=w["coach"])
    assert listed.status_code == 200, listed.text[:300]
    assert "tap" not in next(m for m in listed.json()["members"] if m["label"] == "Maya Chen")


async def test_guardian_gets_player_tap_and_others_get_player_tap(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    members = await _details(api, w["coach"], w["thread"])
    dana = next(m for m in members if m["label"] == "Dana Cruz")
    assert dana["profile"] == {"type": "account", "userId": w["dana"]["userId"]}
    assert dana["tap"] == {"kind": "player", "userId": w["dana"]["userId"]}
    pat = next(m for m in members if m["label"] == "Pat Parent")
    assert pat["tap"] == {"kind": "player", "userId": w["pat"]["userId"]}
    coach_row = next(m for m in members if m["label"] == "Alex Rivera")
    assert coach_row["tap"]["kind"] == "provider"
    assert coach_row["tap"]["slug"]


async def test_aliases_get_alias_tap_and_blocked_get_null(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    as_maya = await _details(api, await on_the_phone(w["maya"]), w["thread"])
    aliases = [m for m in as_maya if not m["me"] and m["shownAs"] == "alias"]
    assert len(aliases) > 0
    for member in aliases:
        assert member["tap"] == {"kind": "alias"}
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w["teacher"]["userId"], w["dana"]["userId"]])
    blocked = next(m for m in await _details(api, w["coach"], w["thread"]) if m["label"] == "Dana Cruz")
    assert blocked["tap"] is None


async def test_parent_viewer_gets_no_student_targets(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    members = await _details(api, await on_the_phone(w["pat"]), w["thread"])
    assert not any(m["tap"] is not None and m["tap"]["kind"] == "student" for m in members)


async def test_minor_on_their_own_account_gets_a_student_tap(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    teen = await world.player("Teen")
    [teen_row] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [teen["userId"]])
    await _db.db.query("UPDATE players SET birth_date = $2 WHERE id = $1", [teen_row["id"], f"{int(world.today()[:4]) - 15}-06-01"])
    await _db.db.query(
        "INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, $3) ON CONFLICT (provider_id, player_id) DO NOTHING",
        [w["teacher"]["providerId"], teen_row["id"], "booking"],
    )
    taps = await member_taps(_db.db, w["teacher"], [{"userId": teen["userId"], "shownAs": "real"}])
    assert taps[teen["userId"]]["tap"] == {"kind": "student", "playerId": teen_row["id"]}
    assert taps[teen["userId"]]["profile"] == {"type": "person", "playerId": teen_row["id"]}
