import json

import httpx
import pytest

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
    [leo] = [k["id"] for k in await people.kids(dave, ("Leo Kim",), "green_ball")]
    maya_id = await people.player_id(maya["userId"])
    sam_id = await people.player_id(sam["userId"])
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    for person, pid in ((maya, maya_id), (sam, sam_id), (dave, leo)):
        joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": code["code"], "playerId": pid})
        assert joined.status_code in (200, 201), joined.text[:300]
    mine = await people.session_id(
        (await world.lesson(teacher, kind="private", title="Private", capacity=1, methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    clinic = await people.session_id(
        (await world.lesson(teacher, kind="group", title="Clinic", capacity=4, audience="all", methods=["cash"], priceCents=3000))["offering"]["id"]
    )
    olivia = await people.session_id(
        (await world.lesson(other, kind="private", title="Olivia private", capacity=1, startTime="17:00", methods=["cash"], priceCents=9000))["offering"]["id"]
    )
    await people.book(api, maya, mine, method="cash")
    await people.book(api, dave, clinic, playerIds=[leo], method="cash")
    await people.book(api, maya, clinic, method="cash")
    await people.book(api, sam, clinic, method="cash")
    await people.book(api, maya, olivia, method="cash")
    for sid, hours in ((mine, 3), (clinic, 4), (olivia, 8)):
        await _db.db.query(
            "UPDATE sessions SET starts_at = now() - make_interval(hours => $2), ends_at = now() - make_interval(hours => $2 - 1) WHERE id = $1", [sid, hours]
        )
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE status = 'confirmed'")
    for sid, pid, note in ((mine, maya_id, "shared recap"), (clinic, maya_id, "CANARY-MAYA-CLINIC"), (clinic, leo, "CANARY-LEO-CLINIC")):
        saved = await api.put(f"/v1/coach/sessions/{sid}/players/{pid}/note", headers=coach, json={"note": note})
        assert saved.status_code == 200, saved.text[:300]
    return {
        "teacher": teacher,
        "coach": coach,
        "other": other,
        "maya": maya,
        "sam": sam,
        "dave": dave,
        "leo": leo,
        "maya_id": maya_id,
        "sam_id": sam_id,
        "mine": mine,
        "clinic": clinic,
        "olivia": olivia,
    }


async def _block(kind: str, w: dict, learner: dict) -> None:
    if kind == "business":
        await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [w["teacher"]["providerId"], learner["userId"]])
    elif kind == "learner_blocks_coach":
        await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [learner["userId"], w["teacher"]["userId"]])
    else:
        await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w["teacher"]["userId"], learner["userId"]])


async def _unblock() -> None:
    await _db.db.query("DELETE FROM provider_blocks")
    await _db.db.query("DELETE FROM user_blocks")


@pytest.mark.parametrize("kind", ["business", "learner_blocks_coach", "coach_blocks_learner"])
async def test_any_block_hides_coach_lessons_from_the_family(api: httpx.AsyncClient, kind: str) -> None:
    w = await _world(api)
    maya = await on_the_phone(w["maya"])
    seen = await api.get(f"/v1/sessions/{w['mine']}/players/{w['maya_id']}", headers=maya)
    assert seen.json()["role"] == "learner"
    await _block(kind, w, w["maya"])
    assert refusal(await api.get(f"/v1/sessions/{w['mine']}/players/{w['maya_id']}", headers=maya))[0:2] == (404, "not_found")
    history = await api.get(f"/v1/players/{w['maya_id']}/lessons", headers=maya)
    assert [row["sessionId"] for row in history.json()["items"]] == [w["olivia"]]
    olivia = await api.get(f"/v1/sessions/{w['olivia']}/players/{w['maya_id']}", headers=maya)
    assert olivia.json()["role"] == "learner"
    await _unblock()
    assert (await api.get(f"/v1/sessions/{w['mine']}/players/{w['maya_id']}", headers=maya)).json()["role"] == "learner"
    history = await api.get(f"/v1/players/{w['maya_id']}/lessons", headers=maya)
    assert [row["sessionId"] for row in history.json()["items"]] == [w["mine"], w["clinic"], w["olivia"]]


@pytest.mark.parametrize("kind", ["business", "learner_blocks_coach", "coach_blocks_learner"])
async def test_any_block_hides_the_guardian_child_lessons(api: httpx.AsyncClient, kind: str) -> None:
    w = await _world(api)
    dave = await on_the_phone(w["dave"])
    assert (await api.get(f"/v1/sessions/{w['clinic']}/players/{w['leo']}", headers=dave)).json()["role"] == "learner"
    await _block(kind, w, w["dave"])
    assert refusal(await api.get(f"/v1/sessions/{w['clinic']}/players/{w['leo']}", headers=dave))[0:2] == (404, "not_found")
    history = await api.get(f"/v1/players/{w['leo']}/lessons", headers=dave)
    assert history.json()["items"] == []
    await _unblock()


@pytest.mark.parametrize("kind", ["business", "learner_blocks_coach", "coach_blocks_learner"])
async def test_booking_and_payment_access_ignores_blocks(api: httpx.AsyncClient, kind: str) -> None:
    w = await _world(api)
    maya = await on_the_phone(w["maya"])
    [booking] = await _db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [w["mine"], w["maya_id"]])

    async def snapshot() -> str:
        mine = await api.get("/v1/bookings", headers=maya, params={"scope": "past"})
        one = await api.get(f"/v1/bookings/{booking['id']}", headers=maya)
        paid = await api.get("/v1/payments", headers=maya)
        return json.dumps([mine.json(), one.json(), paid.json()])

    before = await snapshot()
    await _block(kind, w, w["maya"])
    assert await snapshot() == before
    await _unblock()


@pytest.mark.parametrize("kind", ["learner_blocks_coach", "coach_blocks_learner"])
async def test_person_block_hides_the_pair_from_the_coach_surfaces(api: httpx.AsyncClient, kind: str) -> None:
    w = await _world(api)
    coach = w["coach"]
    base = f"/v1/sessions/{w['mine']}/players/{w['maya_id']}"
    assert (await api.get(base, headers=coach)).json()["role"] == "coach"
    await _block(kind, w, w["maya"])
    assert refusal(await api.get(base, headers=coach))[0:2] == (404, "not_found")
    assert refusal(await api.put(f"/v1/coach/sessions/{w['mine']}/players/{w['maya_id']}/note", headers=coach, json={"note": "after"}))[0:2] == (
        404,
        "not_found",
    )
    assert refusal(await api.put(f"/v1/coach/sessions/{w['mine']}/players/{w['maya_id']}/levels/serve", headers=coach, json={"tier": 4}))[0:2] == (
        404,
        "not_found",
    )
    assert refusal(await api.put(f"/v1/coach/sessions/{w['mine']}/players/{w['maya_id']}/skills", headers=coach, json={"skills": ["serve"]}))[0:2] == (
        404,
        "not_found",
    )
    [row] = await _db.db.query("SELECT note FROM lesson_notes WHERE session_id = $1 AND player_id = $2", [w["mine"], w["maya_id"]])
    assert row["note"] == "shared recap"
    assert await _db.db.query("SELECT 1 FROM skill_levels") == []
    await _unblock()
    assert (await api.get(base, headers=coach)).json()["role"] == "coach"


@pytest.mark.parametrize("kind", ["learner_blocks_coach", "coach_blocks_learner"])
async def test_person_block_drops_the_pair_from_roster_and_history(api: httpx.AsyncClient, kind: str) -> None:
    w = await _world(api)
    coach = w["coach"]

    async def names() -> list[str]:
        seen = await api.get(f"/v1/sessions/{w['clinic']}/players/{w['sam_id']}", headers=coach)
        return sorted(row["name"] for row in seen.json()["roster"])

    assert await names() == ["Leo Kim", "Maya Chen", "Sam Okafor"]
    await _block(kind, w, w["maya"])
    assert await names() == ["Leo Kim", "Sam Okafor"]
    await _unblock()
    await _block(kind, w, w["dave"])
    assert await names() == ["Maya Chen", "Sam Okafor"]
    page = await api.get(f"/v1/coach/clients/{w['maya_id']}", headers=coach)
    assert "CANARY-LEO-CLINIC" not in json.dumps(page.json())
    history = await api.get(f"/v1/coach/clients/{w['maya_id']}", headers=coach)
    assert [row["sessionId"] for row in history.json()["history"]] == [w["mine"], w["clinic"]]
    await _unblock()


async def test_business_block_hides_the_pair_from_the_coach_surfaces(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = w["coach"]
    base = f"/v1/sessions/{w['mine']}/players/{w['maya_id']}"
    assert (await api.get(base, headers=coach)).json()["role"] == "coach"
    await _db.db.query(
        "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2), ($1, $3)", [w["teacher"]["providerId"], w["maya"]["userId"], w["dave"]["userId"]]
    )
    assert refusal(await api.get(base, headers=coach))[0:2] == (404, "not_found")
    assert refusal(await api.put(f"/v1/coach/sessions/{w['mine']}/players/{w['maya_id']}/note", headers=coach, json={"note": "after"}))[0:2] == (
        404,
        "not_found",
    )
    assert refusal(await api.put(f"/v1/coach/sessions/{w['mine']}/players/{w['maya_id']}/levels/serve", headers=coach, json={"tier": 4}))[0:2] == (
        404,
        "not_found",
    )
    assert refusal(await api.put(f"/v1/coach/sessions/{w['mine']}/players/{w['maya_id']}/skills", headers=coach, json={"skills": ["serve"]}))[0:2] == (
        404,
        "not_found",
    )
    [row] = await _db.db.query("SELECT note FROM lesson_notes WHERE session_id = $1 AND player_id = $2", [w["mine"], w["maya_id"]])
    assert row["note"] == "shared recap"
    assert await _db.db.query("SELECT 1 FROM skill_levels") == []
    await _unblock()
    assert (await api.get(base, headers=coach)).json()["role"] == "coach"
