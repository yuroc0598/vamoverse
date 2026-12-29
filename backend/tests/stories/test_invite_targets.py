import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed

FREE_WHOLE = [{"label": "Whole camp", "priceCents": 0}]


async def _coach_world(name: str = "Alex Rivera"):
    teacher, _ = await people.coach(name)
    await _db.db.query("UPDATE providers SET rate_private_cents = 8000, private_minutes = 60 WHERE id = $1", [teacher["providerId"]])
    await _db.db.query(
        "INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 3, '09:00', '12:00')",
        [teacher["providerId"]],
    )
    return teacher, await on_the_phone(teacher)


async def _join(api: httpx.AsyncClient, teacher, person, player_id: str | None = None) -> dict:
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    body = {"code": code["code"]}
    if player_id:
        body["playerId"] = player_id
    joined = await api.post("/v1/me/coaches", headers=keyed(await on_the_phone(person)), json=body)
    assert joined.status_code in (200, 201), joined.text[:300]
    player = {"id": await people.player_id(person["userId"])}
    return {"person": person, "player_id": player["id"]}


async def _targets(api: httpx.AsyncClient, coach, player_id: str) -> httpx.Response:
    return await api.get(f"/v1/coach/clients/{player_id}/invite-targets", headers=coach)


async def _junior_pair(api: httpx.AsyncClient, teacher, coach, parent_name: str = "Dave Kim", kid_name: str = "Leo Kim"):
    parent = await world.player(parent_name)
    kid = await world.junior(parent, kid_name, 2015)
    await _join(api, teacher, parent, kid["id"])
    return parent, kid


async def test_targets_shape_for_an_adult_client(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    maya = await world.player("Maya")
    client = await _join(api, teacher, maya)
    got = await _targets(api, coach, client["player_id"])
    assert got.status_code == 200, got.text[:300]
    result = got.json()
    assert sorted(result.keys()) == ["events", "groups", "player", "private"]
    assert result["player"] == {"id": client["player_id"], "displayName": "Maya", "isChild": False, "guardianName": None}
    assert result["private"] == {"available": True, "reason": None, "lengthMinutes": 60, "priceText": "$80", "place": None, "whenText": None}
    assert sorted(result["private"].keys()) == ["available", "lengthMinutes", "place", "priceText", "reason", "whenText"]


async def test_targets_private_not_offered_reasons(api: httpx.AsyncClient) -> None:
    hitter = await world.coach("Sam Hitter")
    await _db.db.query("UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    ava = await world.player("Ava")
    joined = await _join(api, hitter, ava)
    got = await _targets(api, await on_the_phone(hitter), joined["player_id"])
    assert got.json()["private"] == {"available": False, "reason": "not_offered", "lengthMinutes": None, "priceText": None, "place": None, "whenText": None}

    teacher, coach = await _coach_world("No Rate")
    await _db.db.query("UPDATE providers SET rate_private_cents = NULL WHERE id = $1", [teacher["providerId"]])
    one = await _join(api, teacher, await world.player("One"))
    assert (await _targets(api, coach, one["player_id"])).json()["private"]["reason"] == "setup_incomplete"

    teacher2, coach2 = await _coach_world("No Length")
    await _db.db.query("UPDATE providers SET private_minutes = NULL WHERE id = $1", [teacher2["providerId"]])
    two = await _join(api, teacher2, await world.player("Two"))
    assert (await _targets(api, coach2, two["player_id"])).json()["private"]["reason"] == "setup_incomplete"

    teacher3, coach3 = await _coach_world("No Hours")
    await _db.db.query("DELETE FROM provider_hours WHERE provider_id = $1", [teacher3["providerId"]])
    three = await _join(api, teacher3, await world.player("Three"))
    assert (await _targets(api, coach3, three["player_id"])).json()["private"] == {
        "available": False,
        "reason": "setup_incomplete",
        "lengthMinutes": None,
        "priceText": None,
        "place": None,
        "whenText": None,
    }


async def test_targets_free_private_rate(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    await _db.db.query("UPDATE providers SET rate_private_cents = 0 WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya")
    client = await _join(api, teacher, maya)
    result = (await _targets(api, coach, client["player_id"])).json()
    assert result["private"]["available"] is True
    assert result["private"]["priceText"] == "Free"


async def test_targets_no_private_for_unconnected_client(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    walkin = await world.player("Walk In")
    player = {"id": await people.player_id(walkin["userId"])}
    await _db.db.query(
        "INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking') ON CONFLICT DO NOTHING",
        [teacher["providerId"], player["id"]],
    )
    await _db.db.query("DELETE FROM connections")
    result = (await _targets(api, coach, player["id"])).json()
    assert result["private"] == {"available": False, "reason": "unavailable", "lengthMinutes": None, "priceText": None, "place": None, "whenText": None}


async def test_targets_lists_only_fitting_open_groups(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    maya = await world.player("Maya")
    client = await _join(api, teacher, maya)
    pid = client["player_id"]
    open_lesson = await world.lesson(teacher, kind="group", title="Open clinic", capacity=4, priceCents=4000, methods=["cash"], audience="adults")
    full = await world.lesson(teacher, kind="group", title="Full clinic", capacity=1, priceCents=4000, methods=["cash"], audience="adults", startTime="19:00")
    [full_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [full["offering"]["id"]])
    zoe = await world.player("Zoe")
    await _join(api, teacher, zoe)
    zoe_id = {"id": await people.player_id(zoe["userId"])}
    added = await api.post(f"/v1/coach/sessions/{full_session['id']}/players", headers=keyed(coach), json={"playerId": zoe_id["id"]})
    assert added.status_code == 201, added.text[:300]
    booked = await world.lesson(teacher, kind="group", title="Already in", capacity=4, priceCents=4000, methods=["cash"], audience="adults", startTime="20:00")
    [booked_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [booked["offering"]["id"]])
    other = await world.player("Zoe Other")
    await _join(api, teacher, other)
    other_id = {"id": await people.player_id(other["userId"])}
    invited = await api.post(f"/v1/coach/sessions/{booked_session['id']}/invites", headers=keyed(coach), json={"playerId": other_id["id"]})
    assert invited.status_code == 201, invited.text[:300]
    mine_invite = await api.post(f"/v1/coach/sessions/{booked_session['id']}/invites", headers=keyed(coach), json={"playerId": pid})
    assert mine_invite.status_code == 201, mine_invite.text[:300]
    await world.lesson(teacher, kind="group", title="Juniors only", capacity=4, priceCents=4000, methods=["cash"], audience="juniors", startTime="17:00")
    stranger = await world.coach("Other Coach")
    await world.lesson(stranger, kind="group", title="Elsewhere", capacity=4, priceCents=4000, methods=["cash"], audience="adults")
    result = (await _targets(api, coach, pid)).json()
    assert [g["title"] for g in result["groups"]] == ["Open clinic"]
    [group] = result["groups"]
    [open_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [open_lesson["offering"]["id"]])
    assert group["offeringId"] == open_lesson["offering"]["id"]
    assert group["kind"] == "group"
    assert group["nextSessionId"] == open_session["id"]
    assert group["eligible"] is True
    assert sorted(group.keys()) == ["eligible", "kind", "nextSessionId", "nextStartsAt", "offeringId", "place", "priceText", "subtitle", "title", "whenText"]
    assert group["subtitle"]
    assert group["whenText"]


async def test_targets_leaves_out_archived_groups(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    maya = await world.player("Maya")
    client = await _join(api, teacher, maya)
    gone = await world.lesson(teacher, kind="group", title="Archived clinic", capacity=4, priceCents=4000, methods=["cash"], audience="adults")
    await world.lesson(teacher, kind="group", title="Live clinic", capacity=4, priceCents=4000, methods=["cash"], audience="adults", startTime="19:00")
    await _db.db.query("UPDATE offerings SET status = 'archived' WHERE id = $1", [gone["offering"]["id"]])
    result = (await _targets(api, coach, client["player_id"])).json()
    assert [g["title"] for g in result["groups"]] == ["Live clinic"]


async def test_targets_junior_camp_open_but_not_signed_or_full(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    parent, kid = await _junior_pair(api, teacher, coach)
    open_camp = await people.make_camp(api, coach, [], options=FREE_WHOLE, audience="juniors", capacity=10, days=14, title="Open Junior Camp")
    signed_camp = await people.make_camp(api, coach, [], options=FREE_WHOLE, audience="juniors", capacity=10, days=14)
    signed = await api.post(
        f"/v1/events/{signed_camp['event_id']}/registrations",
        headers=keyed(await on_the_phone(parent)),
        json={"optionId": signed_camp["option_id"], "playerId": kid["id"], "photoConsent": True},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    result = (await _targets(api, coach, kid["id"])).json()
    assert [e["title"] for e in result["events"]] == ["Open Junior Camp"]
    assert result["events"][0]["eventId"] == open_camp["event_id"]


async def test_targets_leaves_out_full_camps(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    maya = await world.player("Maya")
    client = await _join(api, teacher, maya)
    zoe = await world.player("Zoe")
    await _join(api, teacher, zoe)
    full = await people.make_camp(api, coach, [], options=FREE_WHOLE, audience="adults", capacity=1, days=14, title="Full Camp")
    await people.make_camp(api, coach, [], options=FREE_WHOLE, audience="adults", capacity=10, days=14, title="Open Camp")
    zoe_id = {"id": await people.player_id(zoe["userId"])}
    signed = await api.post(
        f"/v1/events/{full['event_id']}/registrations",
        headers=keyed(await on_the_phone(zoe)),
        json={"optionId": full["option_id"], "playerId": zoe_id["id"], "photoConsent": True},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    result = (await _targets(api, coach, client["player_id"])).json()
    assert [e["title"] for e in result["events"]] == ["Open Camp"]


async def test_targets_leaves_out_closed_camps(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    maya = await world.player("Maya")
    client = await _join(api, teacher, maya)
    closed = await people.make_camp(api, coach, [], options=FREE_WHOLE, audience="adults", capacity=10, days=14, title="Closed Camp")
    await people.make_camp(api, coach, [], options=FREE_WHOLE, audience="adults", capacity=10, days=14, title="Open Camp")
    await _db.db.query("UPDATE events SET signup_deadline = now() - interval '1 hour' WHERE id = $1", [closed["event_id"]])
    result = (await _targets(api, coach, client["player_id"])).json()
    assert [e["title"] for e in result["events"]] == ["Open Camp"]


async def test_targets_blocked_person_gets_neutral_empty(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    await world.lesson(teacher, kind="group", title="Open clinic", capacity=4, priceCents=4000, methods=["cash"], audience="adults")
    await people.make_camp(api, coach, [], options=FREE_WHOLE, audience="adults", capacity=10, days=14)
    by_coach = await world.player("Blocked By Coach")
    by_coach_join = await _join(api, teacher, by_coach)
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], by_coach["userId"]])
    by_person = await world.player("Blocked The Coach")
    by_person_join = await _join(api, teacher, by_person)
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [by_person["userId"], teacher["userId"]])
    for join in (by_coach_join, by_person_join):
        result = (await _targets(api, coach, join["player_id"])).json()
        assert result["private"] == {"available": False, "reason": "unavailable", "lengthMinutes": None, "priceText": None, "place": None, "whenText": None}
        assert result["groups"] == []
        assert result["events"] == []


async def test_targets_refuses_non_clients(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    stranger = await world.player("Not A Client")
    sid = {"id": await people.player_id(stranger["userId"])}
    assert refusal(await _targets(api, coach, sid["id"]))[0:2] == (404, "not_found")
    maya = await world.player("Maya")
    client = await _join(api, teacher, maya)
    await _db.db.query("UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2", [teacher["providerId"], client["player_id"]])
    assert refusal(await _targets(api, coach, client["player_id"]))[0:2] == (404, "not_found")
    other = await world.coach("Other Coach")
    theirs = await world.player("Theirs")
    await _join(api, other, theirs)
    tid = {"id": await people.player_id(theirs["userId"])}
    assert refusal(await _targets(api, coach, tid["id"]))[0:2] == (404, "not_found")
    assert refusal(await _targets(api, coach, "ply_does_not_exist"))[0:2] == (404, "not_found")


async def test_targets_refuses_removed_players(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    _, kid = await _junior_pair(api, teacher, coach)
    assert (await _targets(api, coach, kid["id"])).json()["player"]["id"] == kid["id"]
    await _db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [kid["id"]])
    assert refusal(await _targets(api, coach, kid["id"]))[0:2] == (404, "not_found")


async def test_targets_is_for_providers_only(api: httpx.AsyncClient) -> None:
    _, _coach = await _coach_world()
    maya = await world.player("Maya")
    pid = {"id": await people.player_id(maya["userId"])}
    assert refusal(await api.get(f"/v1/coach/clients/{pid['id']}/invite-targets", headers=await on_the_phone(maya)))[0:2] == (
        403,
        "forbidden",
    )


async def test_targets_writes_nothing(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_world()
    maya = await world.player("Maya")
    client = await _join(api, teacher, maya)
    await world.lesson(teacher, kind="group", title="Open clinic", capacity=4, priceCents=4000, methods=["cash"], audience="adults")
    await people.make_camp(api, coach, [], options=FREE_WHOLE, audience="adults", capacity=10, days=14)

    async def count() -> int:
        [row] = await _db.db.query(
            "SELECT (SELECT count(*) FROM bookings) + (SELECT count(*) FROM event_registrations) + (SELECT count(*) FROM clients)"
            " + (SELECT count(*) FROM notifications) + (SELECT count(*) FROM offerings) + (SELECT count(*) FROM sessions) AS n"
        )
        return row["n"]

    before = await count()
    await _targets(api, coach, client["player_id"])
    await _targets(api, coach, client["player_id"])
    assert await count() == before
