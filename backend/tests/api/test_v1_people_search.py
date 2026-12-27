from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

SEARCH = "/v1/people/search"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _privacy(user_id: str, **levels: str) -> None:
    cols = {"name": "name_searchable", "username": "find_by_username", "phone": "find_by_phone", "email": "find_by_email"}
    await db.db.query(f"UPDATE users SET {', '.join(f'{cols[k]} = ${i + 2}' for i, k in enumerate(levels))} WHERE id = $1", [user_id, *levels.values()])


async def _follow_both(api: httpx.AsyncClient, a: dict[str, str], b_id: str, b: dict[str, str], a_id: str) -> None:
    assert (await api.post("/v1/follows", headers=_new(a), json={"userId": b_id})).status_code in (200, 201)
    assert (await api.post("/v1/follows", headers=_new(b), json={"userId": a_id})).status_code in (200, 201)


async def _names(results: list[dict]) -> list[str]:
    return [row["name"] for row in results]


async def test_find_finds_everybody_by_name_and_username(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    await world.player("Nina Shown")
    by_name = (await api.post(SEARCH, headers=seeker, json={"query": "Nina"})).json()["results"]
    assert "Nina Shown" in await _names(by_name)
    [row] = [row for row in by_name if row["name"] == "Nina Shown"]
    by_handle = (await api.post(SEARCH, headers=seeker, json={"query": f"@{row['username']}"})).json()["results"]
    assert "Nina Shown" in await _names(by_handle)


async def test_find_connections_hides_strangers(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    alex = await world.player("Alex Rivera")
    priya = await on_the_phone(await world.player("Priya Shah"))
    await _privacy(maya["userId"], name="connections", username="connections", phone="connections", email="connections")
    assert (await api.post(SEARCH, headers=priya, json={"query": "Maya"})).json()["results"] == []
    await _follow_both(api, await on_the_phone(alex), maya["userId"], await on_the_phone(maya), alex["userId"])
    found = (await api.post(SEARCH, headers=await on_the_phone(alex), json={"query": "Maya"})).json()["results"]
    assert "Maya Chen" in await _names(found)


async def test_find_no_one_hides_from_everybody(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    alex = await world.player("Alex Rivera")
    await _follow_both(api, await on_the_phone(alex), maya["userId"], await on_the_phone(maya), alex["userId"])
    await _privacy(maya["userId"], name="none", username="none", phone="none", email="none")
    assert (await api.post(SEARCH, headers=await on_the_phone(alex), json={"query": "Maya"})).json()["results"] == []
    priya = await on_the_phone(await world.player("Priya Shah"))
    assert (await api.post(SEARCH, headers=priya, json={"query": "Maya"})).json()["results"] == []


async def test_find_phone_and_email_need_the_full_address_and_an_open_switch(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    [row] = await db.db.query("SELECT phone, email FROM users WHERE id = $1", [maya["userId"]])
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    assert "Maya Chen" in await _names((await api.post(SEARCH, headers=seeker, json={"query": row["phone"]})).json()["results"])
    assert (await api.post(SEARCH, headers=seeker, json={"query": row["phone"][:8]})).json()["results"] == []
    assert "Maya Chen" in await _names((await api.post(SEARCH, headers=seeker, json={"query": row["email"]})).json()["results"])
    await _privacy(maya["userId"], phone="none", email="none")
    assert (await api.post(SEARCH, headers=seeker, json={"query": row["phone"]})).json()["results"] == []
    assert (await api.post(SEARCH, headers=seeker, json={"query": row["email"]})).json()["results"] == []


async def test_find_hides_blocked_people_both_ways(api: httpx.AsyncClient) -> None:
    from app.core.db import tx
    from app.domains.students.service.blocks import block_user

    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Seeker")
    async with tx() as t:
        await block_user(t, maya["userId"], sam["userId"])
    maya_phone, sam_phone = await on_the_phone(maya), await on_the_phone(sam)
    assert (await api.post(SEARCH, headers=sam_phone, json={"query": "Maya"})).json()["results"] == []
    assert (await api.post(SEARCH, headers=maya_phone, json={"query": "Sam Seeker"})).json()["results"] == []


async def test_find_city_and_rating_follow_profile_switches(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    await db.db.query("UPDATE users SET city = 'Fremont' WHERE id = $1", [maya["userId"]])
    await db.db.query("UPDATE players SET ntrp = 3.0 WHERE user_id = $1", [maya["userId"]])
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    [row] = (await api.post(SEARCH, headers=seeker, json={"query": "Maya"})).json()["results"]
    assert row["city"] == "Fremont" and row["ntrp"] is not None
    await db.db.query("INSERT INTO profile_line_visibility (owner_user_id, line, visible) VALUES ($1, 'city', false), ($1, 'rating', false)", [maya["userId"]])
    [row] = (await api.post(SEARCH, headers=seeker, json={"query": "Maya"})).json()["results"]
    assert (row["city"], row["area"], row["ntrp"], row["utr"], row["ratingText"]) == (None, None, None, None, None)
    assert (await api.post(SEARCH, headers=seeker, json={"query": "Maya", "area": "Fremont"})).json()["results"] == []
    assert (await api.post(SEARCH, headers=seeker, json={"query": "Maya", "level": "low"})).json()["results"] == []


async def test_profile_prefers_the_coach_bio_over_about_me(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET bio = 'Coach bio' WHERE id = $1", [teacher["providerId"]])
    await db.db.query("UPDATE users SET about_me = 'About me' WHERE id = $1", [teacher["userId"]])
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    person = (await api.get(f"/v1/people/{teacher['userId']}", headers=seeker)).json()
    assert person["aboutMe"] == "Coach bio"
    await db.db.query("UPDATE providers SET bio = NULL WHERE id = $1", [teacher["providerId"]])
    person = (await api.get(f"/v1/people/{teacher['userId']}", headers=seeker)).json()
    assert person["aboutMe"] == "About me"


async def test_new_message_includes_known_people_at_no_one(database: db.Db) -> None:
    from app.domains.find.service.people_search import search_for_people

    maya = await world.player("Maya Chen")
    alex = await world.player("Alex Rivera")
    priya = await world.player("Priya Shah")
    await _chat_between(alex, maya)
    await _privacy(maya["userId"], name="none", username="none", phone="none", email="none")
    found = await search_for_people(db.db, alex, "Maya", "new_message", None)
    assert "Maya Chen" in await _names(found["results"])
    missing = await search_for_people(db.db, priya, "Maya", "new_message", None)
    assert missing["results"] == []


async def _chat_between(a: dict, b: dict, kind: str = "pair") -> None:
    import uuid as _uuid

    conversation = f"cnv_{_uuid.uuid4().hex[:12]}"
    if kind == "direct":
        [row] = await db.db.query("SELECT user_id, id AS provider_id FROM providers WHERE user_id = $1 OR user_id = $2", [a["userId"], b["userId"]])
        other = b["userId"] if row["user_id"] == a["userId"] else a["userId"]
        await db.db.query(
            "INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ($1, $2, 'direct', $3, 'chat')",
            [conversation, row["provider_id"], other],
        )
    else:
        first, second = sorted([a["userId"], b["userId"]])
        await db.db.query(
            "INSERT INTO conversations (id, kind, pair_user_a, pair_user_b, title) VALUES ($1, 'pair', $2, $3, 'chat')",
            [conversation, first, second],
        )
    await db.db.query("INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)", [conversation, a["userId"], b["userId"]])
    await db.db.query(
        "INSERT INTO messages (id, conversation_id, sender_user_id, body, kind) VALUES ($1, $2, $3, 'hi', 'text')",
        [f"msg_{conversation}", conversation, a["userId"]],
    )


async def _disconnect(a_id: str, b_id: str) -> None:
    await db.db.query(
        "DELETE FROM follows WHERE (follower_user_id = $1 AND followed_user_id = $2) OR (follower_user_id = $2 AND followed_user_id = $1)",
        [a_id, b_id],
    )
    await db.db.query("DELETE FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)", [a_id, b_id])


async def test_group_chats_and_silent_direct_chats_do_not_count_as_knowing(database: db.Db) -> None:
    from app.domains.find.service.people_search import search_for_people

    maya = await world.player("Maya Chen")
    alex = await world.player("Alex Rivera")
    teacher = await world.coach("Zed Coach")
    lesson = await world.lesson(teacher)
    [existing] = await db.db.query("SELECT id FROM conversations WHERE offering_id = $1", [lesson["offering"]["id"]])
    group = existing["id"]
    await db.db.query("INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)", [group, alex["userId"], maya["userId"]])
    await db.db.query(
        "INSERT INTO messages (id, conversation_id, sender_user_id, body, kind) VALUES ($1, $2, $3, 'hi all', 'text')",
        [f"msg_{group}", group, maya["userId"]],
    )
    await _chat_between(alex, maya)
    await db.db.query("DELETE FROM messages WHERE sender_user_id = $1", [alex["userId"]])
    await _privacy(maya["userId"], name="none", username="none", phone="none", email="none")
    assert (await search_for_people(db.db, alex, "Maya", "new_message", None))["results"] == []


async def test_direct_chats_with_a_message_count_as_knowing(database: db.Db) -> None:
    from app.domains.find.service.people_search import search_for_people

    teacher = await world.coach("Alex Rivera")
    parent = await world.player("Dave Kim")
    await _chat_between(teacher, parent, kind="direct")
    await _privacy(parent["userId"], name="none", username="none", phone="none", email="none")
    found = await search_for_people(db.db, teacher, "Dave", "new_message", None)
    assert "Dave Kim" in await _names(found["results"])


async def test_new_message_never_lists_self_or_blocked(database: db.Db) -> None:
    from app.domains.find.service.people_search import search_for_people

    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Seeker")
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [maya["userId"], sam["userId"]])
    assert (await search_for_people(db.db, maya, "Maya", "new_message", None))["results"] == []
    assert (await search_for_people(db.db, sam, "Maya", "new_message", None))["results"] == []


async def test_new_message_finds_known_people_by_name_despite_switches(database: db.Db) -> None:
    from app.domains.find.service.people_search import search_for_people

    maya = await world.player("Maya Chen")
    alex = await world.player("Alex Rivera")
    await _chat_between(alex, maya)
    await _privacy(maya["userId"], name="none", username="none")
    found = await search_for_people(db.db, alex, "Maya", "new_message", None)
    assert "Maya Chen" in await _names(found["results"])
    [row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [maya["userId"]])
    await _privacy(maya["userId"], phone="none")
    assert (await search_for_people(db.db, alex, row["phone"], "new_message", None))["results"] == []


async def test_lesson_pick_covers_found_and_known_and_lists_kids(database: db.Db) -> None:
    from app.domains.find.service.people_search import search_for_people

    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    lesson = await world.lesson(teacher, audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[junior["id"]], method="cash")
    await _disconnect(teacher["userId"], parent["userId"])
    await _privacy(parent["userId"], name="none", username="none", phone="none", email="none")
    found = await search_for_people(db.db, teacher, "Dave", "lesson_pick", None)
    [row] = [row for row in found["results"] if row["name"] == "Dave Kim"]
    assert [kid["name"] for kid in row["kids"]] == ["Noah Kim"]
    assert (await search_for_people(db.db, teacher, "Alex", "lesson_pick", None))["results"] == []


async def test_past_bookings_count_as_knowing_each_other(database: db.Db) -> None:
    from app.domains.find.service.people_search import search_for_people

    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    lesson = await world.lesson(teacher, audience="adults")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [lesson["offering"]["id"]])
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    placed = await world.booked(parent, session["id"], playerIds=[mine["id"]], method="cash")
    await _disconnect(teacher["userId"], parent["userId"])
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [placed["booking"]["id"]])
    await _privacy(parent["userId"], name="none", username="none", phone="none", email="none")
    found = await search_for_people(db.db, teacher, "Dave", "new_message", None)
    assert "Dave Kim" in await _names(found["results"])
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [placed["booking"]["id"]])
    assert "Dave Kim" in await _names((await search_for_people(db.db, teacher, "Dave", "new_message", None))["results"])
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", [teacher["providerId"], parent["userId"]]
    )
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1", [thread["id"]])
    assert (await search_for_people(db.db, teacher, "Dave", "new_message", None))["results"] == []


async def test_camp_signups_count_but_waitlists_do_not(database: db.Db) -> None:
    from app.domains.find.service.people_search import search_for_people

    teacher = await world.coach("Alex Rivera")
    parent = await world.player("Dave Kim")
    event = await world.camp(teacher)
    await world.registered(parent, event)
    await _disconnect(teacher["userId"], parent["userId"])
    await _privacy(parent["userId"], name="none", username="none", phone="none", email="none")
    found = await search_for_people(db.db, teacher, "Dave", "new_message", None)
    assert "Dave Kim" in await _names(found["results"])
    await db.db.query("UPDATE event_registrations SET status = 'waitlisted' WHERE booked_by_user_id = $1", [parent["userId"]])
    assert "Dave Kim" in await _names((await search_for_people(db.db, teacher, "Dave", "new_message", None))["results"])
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", [teacher["providerId"], parent["userId"]]
    )
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1", [thread["id"]])
    assert (await search_for_people(db.db, teacher, "Dave", "new_message", None))["results"] == []
