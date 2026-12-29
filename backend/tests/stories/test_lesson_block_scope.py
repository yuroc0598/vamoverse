import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def _past(teacher: dict, session: str) -> None:
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '5 hours', ends_at = now() - interval '4 hours' WHERE id = $1", [session])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1 AND status = 'confirmed'", [session])


async def test_person_block_hides_paid_hitting_reads_and_writes(api: httpx.AsyncClient) -> None:
    hitter = await world.coach("Hank Hitter")
    await _db.db.query(
        "UPDATE providers SET offers_coaching = false, offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 5000 WHERE id = $1",
        [hitter["providerId"]],
    )
    await _db.db.query("UPDATE providers SET safety_status = 'verified', pay_setup_at = now() WHERE id = $1", [hitter["providerId"]])
    maya = await world.player("Maya Chen")
    lesson = await people.session_id(
        (await world.lesson(hitter, kind="hitting", title="Paid hitting", capacity=1, audience="all", priceCents=5000, methods=["cash"]))["offering"]["id"]
    )
    await people.book(api, maya, lesson, method="cash")
    await _past(hitter, lesson)
    maya_id = await people.player_id(maya["userId"])
    assert (await api.get(f"/v1/sessions/{lesson}/players/{maya_id}", headers=await on_the_phone(hitter))).json()["role"] == "coach"
    for blocker, blocked in ((maya["userId"], hitter["userId"]), (hitter["userId"], maya["userId"])):
        await _db.db.query("DELETE FROM user_blocks")
        await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [blocker, blocked])
        assert (await api.get(f"/v1/sessions/{lesson}/players/{maya_id}", headers=await on_the_phone(maya))).status_code == 404
        assert (await api.get(f"/v1/sessions/{lesson}/players/{maya_id}", headers=await on_the_phone(hitter))).status_code == 404
        hank = await on_the_phone(hitter)
        assert (await api.put(f"/v1/coach/sessions/{lesson}/players/{maya_id}/note", headers=hank, json={"note": "x"})).status_code == 404
        assert (await api.put(f"/v1/coach/sessions/{lesson}/players/{maya_id}/skills", headers=hank, json={"skills": ["serve"]})).status_code == 404
        leveled = await api.put(f"/v1/coach/sessions/{lesson}/players/{maya_id}/levels/serve", headers=hank, json={"tier": 2})
        assert leveled.status_code == 404
    assert await _db.db.query("SELECT 1 FROM lesson_notes") == []
    assert await _db.db.query("SELECT 1 FROM skill_levels") == []
    await _db.db.query("DELETE FROM user_blocks")
    hank = await on_the_phone(hitter)
    assert (await api.put(f"/v1/coach/sessions/{lesson}/players/{maya_id}/note", headers=hank, json={"note": "x"})).json()["error"]["details"]["reason"] == (
        "hitting_no_progress"
    )


async def test_blocked_history_filters_before_the_limit(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach("Light Coach")
    heavy_teacher = await world.coach("Heavy Coach")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [heavy_teacher["providerId"]])
    maya = await world.player("Maya Chen")
    light_a = await people.session_id((await world.lesson(teacher, kind="private", title="Light A", capacity=1, startTime="09:00"))["offering"]["id"])
    light_b = await people.session_id((await world.lesson(teacher, kind="private", title="Light B", capacity=1, startTime="10:00"))["offering"]["id"])
    for sid, hours in ((light_a, 400), (light_b, 380)):
        await people.book(api, maya, sid)
        await _db.db.query(
            "UPDATE sessions SET starts_at = now() - make_interval(hours => $2), ends_at = now() - make_interval(hours => $2 - 1) WHERE id = $1",
            [sid, hours],
        )
    heavy = await world.lesson(
        heavy_teacher,
        kind="group",
        title="Heavy daily",
        capacity=4,
        audience="all",
        startDate=world.in_days(1),
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
        endDate=world.in_days(60),
    )
    heavy_ids = await people.session_ids(heavy["offering"]["id"])
    assert len(heavy_ids) > 20
    for n, sid in enumerate(heavy_ids[:54]):
        await people.book(api, maya, sid)
        await _db.db.query(
            "UPDATE sessions SET starts_at = now() - make_interval(hours => $2), ends_at = now() - make_interval(hours => $2 - 1) WHERE id = $1",
            [sid, 10 + n],
        )
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE status = 'confirmed'")
    before = await api.get(f"/v1/players/{await people.player_id(maya['userId'])}/lessons", headers=await on_the_phone(maya))
    assert len(before.json()["items"]) == min(50, len(heavy_ids[:54]) + 2)
    assert {light_a, light_b} - {r["sessionId"] for r in before.json()["items"]} == {light_a, light_b}
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [heavy_teacher["userId"], maya["userId"]])
    after = await api.get(f"/v1/players/{await people.player_id(maya['userId'])}/lessons", headers=await on_the_phone(maya))
    assert [r["sessionId"] for r in after.json()["items"]] == [light_b, light_a]
    await _db.db.query("DELETE FROM user_blocks")
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [maya["userId"], heavy_teacher["userId"]])
    again = await api.get(f"/v1/players/{await people.player_id(maya['userId'])}/lessons", headers=await on_the_phone(maya))
    assert [r["sessionId"] for r in again.json()["items"]] == [light_b, light_a]


async def test_guardian_counts_as_the_person_and_other_families_pass_through(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Guard Coach")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Kim")
    eve = await world.player("Eve Other")
    [leo] = [k["id"] for k in await people.kids(dave, ("Leo Kim",), "green_ball")]
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(dave), json={"code": row["code"], "playerId": leo})
    assert joined.status_code in (200, 201), joined.text[:300]
    session = await people.session_id((await world.lesson(teacher, kind="group", title="Juniors", capacity=4, audience="all"))["offering"]["id"])
    await people.book(api, dave, session, playerIds=[leo], method="cash")
    await _past(teacher, session)
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [eve["userId"], teacher["userId"]])
    assert (await api.get(f"/v1/sessions/{session}/players/{leo}", headers=await on_the_phone(dave))).json()["role"] == "learner"
    await _db.db.query("DELETE FROM user_blocks")
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teacher["userId"], dave["userId"]])
    assert (await api.get(f"/v1/sessions/{session}/players/{leo}", headers=await on_the_phone(dave))).status_code == 404
    assert (await api.get(f"/v1/sessions/{session}/players/{leo}", headers=coach)).status_code == 404
    assert refusal(await api.get(f"/v1/coach/clients/{leo}", headers=coach))[0:2] == (404, "not_found")
    assert (await api.get(f"/v1/players/{leo}/lessons", headers=await on_the_phone(dave))).json()["items"] == []
