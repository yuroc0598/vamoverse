import pytest

from app.core.db import Db, tx
from app.core.errors import AppError
from app.domains.accounts.service.names import child_name_for, reader_names
from app.domains.connections.service import follows as follow_service
from app.domains.students.service.blocks import block_user
from tests import world


async def test_three_messages_then_refused(database: Db) -> None:
    first = await world.player("Ann Lee")
    second = await world.player("Bob Kay")
    state = await follow_service.pair_state(database, first["userId"], second["userId"])
    assert (state["connected"], state["leftA"], state["leftB"]) == (False, 3, 3)
    async with tx() as t:
        assert await follow_service.count_pair_message(t, first["userId"], second["userId"]) == 2
    async with tx() as t:
        assert await follow_service.count_pair_message(t, first["userId"], second["userId"]) == 1
    async with tx() as t:
        assert await follow_service.count_pair_message(t, first["userId"], second["userId"]) == 0
    with pytest.raises(AppError) as refused:
        async with tx() as t:
            await follow_service.count_pair_message(t, first["userId"], second["userId"])
    assert refused.value.details.get("reason") == "limit_reached"
    assert refused.value.message == "You sent 3 messages. You can write more once you and Bob follow each other. Nothing was sent."
    later = await follow_service.pair_state(database, first["userId"], second["userId"])
    assert (later["leftA"], later["leftB"]) == (0, 3)


async def test_blocked_follow_names_the_person(database: Db) -> None:
    first = await world.player("Ann Lee")
    second = await world.player("Jordan Kay")
    await block_user(database, first["userId"], second["userId"])
    with pytest.raises(AppError) as refused:
        await follow_service.follow(database, first, second["userId"], "tap")
    assert refused.value.message == "You can’t follow Jordan."


async def test_follow_counts_and_unfollow_resets_only_connections(database: Db) -> None:
    first = await world.player("Ann Lee")
    second = await world.player("Bob Kay")
    await follow_service.follow(database, first, second["userId"], "tap")
    async with tx() as t:
        await follow_service.count_pair_message(t, first["userId"], second["userId"])
    await follow_service.unfollow(database, first, second["userId"])
    await follow_service.follow(database, first, second["userId"], "tap")
    assert (await follow_service.pair_state(database, first["userId"], second["userId"]))["leftA"] == 2
    await follow_service.follow(database, second, first["userId"], "tap")
    assert (await follow_service.pair_state(database, first["userId"], second["userId"]))["leftA"] is None
    await follow_service.unfollow(database, second, first["userId"])
    assert (await follow_service.pair_state(database, first["userId"], second["userId"]))["leftA"] == 3


async def test_block_ends_follows_and_keeps_counts(database: Db) -> None:
    first = await world.player("Ann Lee")
    second = await world.player("Bob Kay")
    await follow_service.follow(database, first, second["userId"], "tap")
    async with tx() as t:
        await follow_service.count_pair_message(t, first["userId"], second["userId"])
        await follow_service.count_pair_message(t, first["userId"], second["userId"])
    await follow_service.follow(database, second, first["userId"], "tap")
    async with tx() as t:
        await block_user(t, first["userId"], second["userId"])
    state = await follow_service.pair_state(database, first["userId"], second["userId"])
    assert (state["following"], state["followedBy"], state["connected"], state["blocked"]) == (False, False, False, "byMe")
    assert (state["leftA"], state["leftB"]) == (1, 3)


async def test_coming_booking_removes_the_limit(database: Db) -> None:
    coach = await world.coach("Alex Rivera")
    player = await world.player("Maya Chen")
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="adults")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(player, session["id"])
    state = await follow_service.pair_state(database, player["userId"], coach["userId"])
    assert state["comingBooking"] is True
    assert (state["leftA"], state["leftB"]) == (None, None)
    async with tx() as t:
        assert await follow_service.count_pair_message(t, player["userId"], coach["userId"]) is None
    other = await world.player("Zoe Bell")
    assert (await follow_service.pair_state(database, player["userId"], other["userId"]))["comingBooking"] is False


async def test_coming_camp_registration_removes_the_limit(database: Db) -> None:
    coach = await world.coach("Alex Rivera")
    player = await world.player("Maya Chen")
    camp = await world.camp(coach)
    await world.registered(player, camp)
    state = await follow_service.pair_state(database, player["userId"], coach["userId"])
    assert state["comingBooking"] is True
    assert (state["leftA"], state["leftB"]) == (None, None)


async def test_twins_show_username(database: Db) -> None:
    first = await world.player("Sam Lee")
    second = await world.player("Sam Lee")
    third = await world.player("Amy Fay")
    shown = await reader_names(database, third["userId"], [first["userId"], second["userId"], third["userId"]])
    assert (shown[first["userId"]]["showUsername"], shown[second["userId"]]["showUsername"]) == (True, True)
    assert shown[third["userId"]]["showUsername"] is False


async def test_child_name_only_for_family_and_coach(database: Db) -> None:
    parent = await world.player("Dana Cole")
    coach = await world.coach("Alex Rivera")
    stranger = await world.player("Zoe Bell")
    junior = await world.junior(parent, "Max Cole", 2018)
    assert await child_name_for(database, parent["userId"], junior["id"]) == "Max Cole"
    assert await child_name_for(database, stranger["userId"], junior["id"]) is None
    assert await child_name_for(database, coach["userId"], junior["id"]) is None
