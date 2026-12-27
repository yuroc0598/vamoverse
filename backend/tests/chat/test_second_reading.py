from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from pydantic import ValidationError

from app.commands.input_errors import invalid_input
from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.core.paging import PageRequest
from app.domains.chat.inputs import StartInput
from app.domains.chat.service import mentions, person_spans, updates
from app.domains.chat.service.reading import list_messages, thread_locations
from app.domains.chat.service.sending import send_message
from app.domains.chat.service.starting import provider_start_refusal, start_session_thread, start_with_user
from app.domains.chat.service.system import post_system_message
from app.domains.chat.service.threads import (
    direct_thread,
    event_thread,
    group_thread,
    offering_thread,
    start_for_registration,
    sync_members,
)
from app.domains.chat.service.updates import post_update
from tests import world

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import SpanPerson


def test_start_empty_booking_id_with_extras_blames_booking_id() -> None:
    values = {"bookingId": "", "userId": "usr_a027c596bcd94efd866c3607dcdf6ba7"}
    try:
        StartInput.model_validate(values)
    except ValidationError as error:
        body = invalid_input(error, values).body()["error"]
        assert body["details"]["field"] == "bookingId"
        assert list(body["details"]["fieldErrors"]) == ["bookingId"]
        assert len(body["details"]["formErrors"]) == 1
    else:
        raise AssertionError("bookingId '' with extras parsed")


def test_render_update_rejects_group_money() -> None:
    base = {"coach": "Al", "title": "Clinic", "day": "Mon", "from": "9 AM", "to": "10 AM"}
    with pytest.raises(ValueError, match="cannot carry money"):
        updates.render_update("lesson_moved", "coach", {**base, "day": "$5"})


def test_check_mention_spans_rejects_bool_offsets_and_null() -> None:
    with pytest.raises(AppError) as boolean:
        mentions.check_mention_spans("@member", ["r"], [{"ref": "r", "start": True, "end": 7}])
    assert boolean.value.reason == "mention_invalid"
    with pytest.raises(AppError) as null:
        mentions.check_mention_spans("@member", ["r"], None)
    assert null.value.reason == "mention_invalid"


def test_person_spans_omits_shared_and_empty_names() -> None:
    body = "Mia booked, Mia paid"
    people: list[SpanPerson] = [{"userId": "a", "name": "Mia X"}, {"userId": "b", "name": "Mia Y"}, {"userId": "c", "name": "   "}]
    assert person_spans.person_spans(body, people, {"userId": "v", "name": "Vera"}) == []


@pytest.mark.usefixtures("database")
async def test_sync_members_inside_transaction_raises() -> None:
    async with tx() as t:
        with pytest.raises(RuntimeError, match="inside a transaction"):
            await sync_members(t, "cnv_none", "offering")


async def test_thread_locations_unknown_thread_is_not_found(database: db.Db) -> None:
    actor = await world.player()
    with pytest.raises(AppError) as missing:
        await thread_locations(database, actor, "cnv_00000000000000000000000000000000")
    assert missing.value.code == "not_found"


async def test_provider_start_refusal_unknown_coach_is_not_found(database: db.Db) -> None:
    actor = await world.player()
    refusal = await provider_start_refusal(database, actor, "prv_00000000000000000000000000000000")
    assert isinstance(refusal, AppError) and refusal.code == "not_found"


async def test_start_with_self_is_refused(database: db.Db) -> None:
    actor = await world.player()
    with pytest.raises(AppError) as own:
        await start_with_user(database, actor, actor["userId"])
    assert own.value.code == "bad_request"


async def test_coach_starts_with_stranger_unless_blocked(database: db.Db) -> None:
    teacher = await world.coach("Alex Stranger")
    stranger = await world.player("Sam Stranger")
    thread_id = await start_with_user(database, teacher, stranger["userId"])
    [convo] = await database.query("SELECT kind FROM conversations WHERE id = $1", [thread_id])
    assert convo["kind"] == "direct"
    await database.query(
        "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)",
        [stranger["userId"], teacher["userId"]],
    )
    with pytest.raises(AppError) as blocked:
        await start_with_user(database, teacher, stranger["userId"])
    assert (blocked.value.code, blocked.value.reason) == ("forbidden", "blocked_pair")


async def test_post_system_message_without_bookings_writes_nothing(database: db.Db) -> None:
    assert await post_system_message(database, {"bookingIds": []}) is None
    assert await database.query("SELECT count(*) AS n FROM messages") == [{"n": 0}]


async def _group_thread(database: db.Db) -> tuple[Actor, str]:
    teacher = await world.coach()
    await world.lesson(teacher)
    provider_id = teacher["providerId"]
    assert provider_id is not None
    [offering] = await database.query("SELECT id FROM offerings WHERE provider_id = $1", [provider_id])
    return teacher, await offering_thread(database, provider_id, offering["id"])


async def test_send_location_with_mentions_is_refused(database: db.Db) -> None:
    teacher, thread_id = await _group_thread(database)
    with pytest.raises(AppError) as mentions_refused:
        await send_message(database, teacher, thread_id, "hi", ["ref"], None, {"location": {"lat": 1.0, "lng": 2.0}})
    assert mentions_refused.value.reason == "mention_invalid"


async def test_send_contact_with_unknown_player_and_coach(database: db.Db) -> None:
    teacher, thread_id = await _group_thread(database)
    with pytest.raises(AppError) as player:
        await send_message(database, teacher, thread_id, "", rich={"contact": {"playerId": "ply_00000000000000000000000000000000"}})
    assert player.value.code == "not_found"
    with pytest.raises(AppError) as coach:
        await send_message(database, teacher, thread_id, "", rich={"contact": {"providerId": "prv_00000000000000000000000000000000"}})
    assert coach.value.code == "not_found"


async def test_shared_adult_contact_links_for_everyone_in_chat(database: db.Db) -> None:
    teacher = await world.coach("Alex Share")
    dave = await world.player("Dave Share")
    maya = await world.player("Maya Share")
    lesson = await world.lesson(teacher, title="Shared", kind="group", audience="adults", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [dave_player] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [dave["userId"]])
    await world.booked(dave, session["id"], playerIds=[dave_player["id"]], method="cash")
    [contact] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    thread_id = await direct_thread(database, teacher["providerId"], dave["userId"])
    await send_message(database, teacher, thread_id, "", rich={"contact": {"playerId": contact["id"]}})
    seen = await list_messages(database, dave, thread_id, PageRequest(20, "", None))
    [shared] = [m for m in seen["messages"] if m["contact"] is not None]
    assert shared["contact"]["viewHref"] == f"/players/{maya['userId']}"


async def test_shared_child_contact_stays_closed_for_outsiders(database: db.Db) -> None:
    teacher = await world.coach("Alex Kid")
    dave = await world.player("Dave Kid")
    ellen = await world.player("Ellen Kid")
    lesson = await world.lesson(teacher, title="Shared Kid", kind="group", audience="adults", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [dave_player] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [dave["userId"]])
    await world.booked(dave, session["id"], playerIds=[dave_player["id"]], method="cash")
    leo = await world.junior(ellen, "Leo Kid", 2015)
    thread_id = await direct_thread(database, teacher["providerId"], dave["userId"])
    guardian_thread = await direct_thread(database, teacher["providerId"], ellen["userId"])
    await database.query(
        "INSERT INTO messages (id, conversation_id, sender_user_id, kind, body, contact_player_id) VALUES ($1, $2, $3, 'contact', 'Leo Kid', $4)",
        ["msg_contactkid00000000000000000001", thread_id, teacher["userId"], leo["id"]],
    )
    await database.query(
        "INSERT INTO messages (id, conversation_id, sender_user_id, kind, body, contact_player_id) VALUES ($1, $2, $3, 'contact', 'Leo Kid', $4)",
        ["msg_contactkid00000000000000000002", guardian_thread, teacher["userId"], leo["id"]],
    )
    seen = await list_messages(database, dave, thread_id, PageRequest(20, "", None))
    [shared] = [m for m in seen["messages"] if m["contact"] is not None]
    assert shared["contact"]["viewHref"] is None
    guardian_seen = await list_messages(database, ellen, guardian_thread, PageRequest(20, "", None))
    [guardian_shared] = [m for m in guardian_seen["messages"] if m["contact"] is not None]
    assert guardian_shared["contact"]["viewHref"] == f"/people/{leo['id']}"


async def test_send_blocked_and_unconnected_direct(database: db.Db) -> None:
    teacher = await world.coach()
    family = await world.player()
    provider_id = teacher["providerId"]
    assert provider_id is not None
    thread_id = await direct_thread(database, provider_id, family["userId"])
    first = await send_message(database, family, thread_id, "hi")
    assert first["body"] == "hi"
    await database.query(
        "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)",
        [family["userId"], teacher["userId"]],
    )
    with pytest.raises(AppError) as blocked:
        await send_message(database, family, thread_id, "hi")
    assert (blocked.value.code, blocked.value.reason) == ("forbidden", "blocked_pair")


async def test_start_refusals_for_unknown_ids(database: db.Db) -> None:
    actor = await world.player()
    provider = await world.coach()
    own_id = provider["providerId"]
    assert own_id is not None
    own = await provider_start_refusal(database, provider, own_id)
    assert isinstance(own, AppError) and own.code == "bad_request"
    with pytest.raises(AppError) as person:
        await start_with_user(database, actor, "usr_00000000000000000000000000000000")
    assert person.value.code == "not_found"
    with pytest.raises(AppError) as session:
        await start_session_thread(database, actor, "ses_00000000000000000000000000000000")
    assert session.value.code == "not_found"
    with pytest.raises(AppError) as signup:
        await start_for_registration(database, actor, "evr_00000000000000000000000000000000")
    assert signup.value.code == "not_found"
    with pytest.raises(AppError) as event:
        await event_thread(database, "evt_00000000000000000000000000000000")
    assert event.value.code == "not_found"
    with pytest.raises(AppError) as group:
        await group_thread(database, own_id, "grp_00000000000000000000000000000000")
    assert group.value.code == "not_found"


async def test_post_update_wrong_target_scope_and_recipients(database: db.Db) -> None:
    teacher, group_id = await _group_thread(database)
    family = await world.player()
    provider_id = teacher["providerId"]
    assert provider_id is not None
    direct_id = await direct_thread(database, provider_id, family["userId"])
    with pytest.raises(ValueError, match="cannot target a group thread"):
        await post_update(
            database,
            {
                "kind": "booking_confirmed",
                "eventKey": "booking_confirmed:bk_1:t1",
                "actor": "coach",
                "target": {"conversationId": group_id},
                "params": {"headline": "Booked", "coach": "Al", "when": "soon", "where": "here", "who": "Mia"},
                "subject": {"type": "booking", "id": "bk_1"},
            },
        )
    with pytest.raises(ValueError, match="cannot take recipients"):
        await post_update(
            database,
            {
                "kind": "booking_confirmed",
                "eventKey": "booking_confirmed:bk_1:t1",
                "actor": "coach",
                "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
                "params": {"headline": "Booked", "coach": "Al", "when": "soon", "where": "here", "who": "Mia"},
                "subject": {"type": "booking", "id": "bk_1"},
                "recipients": [family["userId"]],
            },
        )
    assert direct_id


async def test_shared_contact_loses_link_after_block(database: db.Db) -> None:
    teacher = await world.coach("Alex Gate")
    dave = await world.player("Dave Gate")
    maya = await world.player("Maya Gate")
    lesson = await world.lesson(teacher, title="Gated", kind="group", audience="adults", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [dave_player] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [dave["userId"]])
    await world.booked(dave, session["id"], playerIds=[dave_player["id"]], method="cash")
    [contact] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    thread_id = await direct_thread(database, teacher["providerId"], dave["userId"])
    await send_message(database, teacher, thread_id, "", rich={"contact": {"playerId": contact["id"]}})
    seen = await list_messages(database, dave, thread_id, PageRequest(20, "", None))
    [shared] = [m for m in seen["messages"] if m["contact"] is not None]
    assert shared["contact"]["viewHref"] == f"/players/{maya['userId']}"
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dave["userId"], maya["userId"]])
    gated = await list_messages(database, dave, thread_id, PageRequest(20, "", None))
    [closed] = [m for m in gated["messages"] if m["contact"] is not None]
    assert closed["contact"]["viewHref"] is None
    assert closed["contact"]["name"] == shared["contact"]["name"]
