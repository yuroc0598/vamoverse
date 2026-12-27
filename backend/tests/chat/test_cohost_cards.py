import sys
import types
from typing import get_args
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio

from app.core import db
from app.core.paging import PageRequest
from app.domains.chat.service.cohost_cards import cohost_list_line, post_cohost_invite
from app.domains.chat.service.inbox import list_threads
from app.domains.chat.service.message_details import unread_count
from app.domains.chat.service.reading import list_messages
from app.domains.events.service.cohost_invites import CohostCardState
from app.main import app
from tests import world
from tests.api.people import HERE, on_the_phone
from tests.coverage import recorded

STUB: dict[str, dict] = {}


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url=HERE) as client:
        yield client


async def _coaches(first: str = "Maria Lopez", second: str = "Alex Rivera") -> tuple:
    maria = await world.coach(first)
    alex = await world.coach(second)
    for coach in (maria, alex):
        await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    return maria, alex


async def _hosted(maria: dict, alex: dict, title: str = "Winter Junior Camp") -> tuple[str, str]:
    camp = await world.camp(maria, title=title, audience="all")
    event_id = camp["event"]["id"]
    [row] = await db.db.query(
        "INSERT INTO event_hosts (id, event_id, user_id, role, status, invited_by_user_id) VALUES ($1, $2, $3, 'cohost', 'invited', $4) RETURNING id",
        ["hst_cohost1", event_id, alex["userId"], maria["userId"]],
    )
    return row["id"], event_id


def _card(host_id: str, event_id: str, maria: dict, alex: dict, state: str, kind: str = "camp") -> dict:
    return {
        "hostId": host_id,
        "eventId": event_id,
        "title": "Winter Junior Camp",
        "kind": kind,
        "days": [{"startsAt": "2026-12-28T09:00:00-08:00", "endsAt": "2026-12-30T12:00:00-08:00"}],
        "timezone": "America/Los_Angeles",
        "place": "Central Park Courts",
        "inviter": {"userId": maria["userId"], "name": "Maria Lopez", "photoUrl": None},
        "invitee": {"userId": alex["userId"], "name": "Alex Rivera", "photoUrl": None},
        "powersText": "As a co-host you can see entries.",
        "powersShort": "See sign-ups, take attendance and message everyone.",
        "state": state,
        "canAnswer": state == "open",
        "path": f"/events/{event_id}/hosts/{host_id}",
    }


async def _install_stub(maria: dict, alex: dict, host_id: str, event_id: str, state: str, kind: str = "camp") -> None:
    card = _card(host_id, event_id, maria, alex, state, kind)
    STUB.clear()
    STUB[host_id] = card

    async def cards(_db: db.Db, host_ids: list[str], viewer_id: str) -> list[dict]:
        if viewer_id not in (maria["userId"], alex["userId"]):
            return []
        return [STUB[hid] for hid in host_ids if hid in STUB]

    module = types.ModuleType("app.domains.events.service.cohost_invites")
    module.cards = cards  # type: ignore[attr-defined]
    sys.modules["app.domains.events.service.cohost_invites"] = module


async def _remove_stub() -> None:
    sys.modules.pop("app.domains.events.service.cohost_invites", None)
    STUB.clear()


async def _bodies(thread_id: str) -> list[tuple]:
    rows = await db.db.query(
        "SELECT audience, body FROM messages WHERE conversation_id = $1 AND update_kind = 'cohost_invite' ORDER BY created_at, audience", [thread_id]
    )
    return [(r["audience"], r["body"]) for r in rows]


async def _list_says(maria: dict, alex: dict, chat: str, to_maria: str, to_alex: str) -> None:
    for me, start in ((maria, to_maria), (alex, to_alex)):
        [thread] = [t for t in await list_threads(db.db, me) if t["id"] == chat]
        assert thread["lastMessage"] == f"{start} the invitation to co-host Winter Junior Camp."


async def test_invite_creates_pair_chat_with_lines(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex)
    await _install_stub(maria, alex, host_id, event_id, "open")
    try:
        out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
        assert len(out["chats"]) == 1
        [thread] = await db.db.query("SELECT kind FROM conversations WHERE id = $1", [out["chats"][0]])
        assert thread["kind"] == "pair"
        assert await _bodies(out["chats"][0]) == [
            ("coach", "You invited Alex to co-host Winter Junior Camp."),
            ("others", "Maria invites you to co-host Winter Junior Camp."),
        ]
        members = {
            r["user_id"]: r["last_read_at"]
            for r in await db.db.query("SELECT user_id, last_read_at FROM conversation_members WHERE conversation_id = $1", [out["chats"][0]])
        }
        assert members[maria["userId"]] is None and members[alex["userId"]] is None
        for me, want in ((maria, 0), (alex, 1)):
            mine = await list_threads(db.db, me)
            [thread] = [t for t in mine if t["id"] == out["chats"][0]]
            assert thread["unread"] == want
        assert await db.db.query("SELECT id FROM notifications WHERE user_id = $1", [alex["userId"]]) == []
        seen = await list_messages(db.db, alex, out["chats"][0], PageRequest(20, "", None))
        [line] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
        assert line["update"] is not None and line["update"]["cohostInvite"]["state"] == "open"
        assert line["update"]["cohostInvite"]["side"] == "received"
        seen_mine = await list_messages(db.db, maria, out["chats"][0], PageRequest(20, "", None))
        [line_mine] = [m for m in seen_mine["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
        assert line_mine["update"] is not None and line_mine["update"]["cohostInvite"]["side"] == "sent"
    finally:
        await _remove_stub()


async def test_second_post_adds_nothing(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, _event_id = await _hosted(maria, alex)
    first = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
    assert await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"]) == {"chats": []}
    assert len(await _bodies(first["chats"][0])) == 2


async def test_taken_back_card(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex)
    await _install_stub(maria, alex, host_id, event_id, "withdrawn")
    try:
        out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
        seen = await list_messages(db.db, maria, out["chats"][0], PageRequest(20, "", None))
        [line] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
        assert line["update"] is not None and line["update"]["cohostInvite"]["state"] == "withdrawn"
        await _list_says(maria, alex, out["chats"][0], "You took back", "Maria took back")
    finally:
        await _remove_stub()


async def test_declined_card(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex)
    await _install_stub(maria, alex, host_id, event_id, "declined")
    try:
        out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
        seen = await list_messages(db.db, alex, out["chats"][0], PageRequest(20, "", None))
        [line] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
        assert line["update"] is not None and line["update"]["cohostInvite"]["state"] == "declined"
        await _list_says(maria, alex, out["chats"][0], "Alex declined", "You declined")
    finally:
        await _remove_stub()


async def test_accepted_card_and_list_line(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex)
    await _install_stub(maria, alex, host_id, event_id, "accepted")
    try:
        out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
        seen = await list_messages(db.db, alex, out["chats"][0], PageRequest(20, "", None))
        [line] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
        assert line["update"] is not None and line["update"]["cohostInvite"]["state"] == "accepted"
        mine = await list_threads(db.db, alex)
        [thread] = [t for t in mine if t["id"] == out["chats"][0]]
        assert thread["lastMessage"] == "You accepted the invitation to co-host Winter Junior Camp."
    finally:
        await _remove_stub()


async def test_event_cancelled_card(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex)
    await _install_stub(maria, alex, host_id, event_id, "event_cancelled")
    try:
        out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
        seen = await list_messages(db.db, alex, out["chats"][0], PageRequest(20, "", None))
        [line] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
        assert line["update"] is not None and line["update"]["cohostInvite"]["state"] == "event_cancelled"
    finally:
        await _remove_stub()


async def test_draft_deleted_leaves_text_only(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, _event_id = await _hosted(maria, alex)
    out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
    await db.db.query("DELETE FROM event_hosts WHERE id = $1", [host_id])
    seen = await list_messages(db.db, alex, out["chats"][0], PageRequest(20, "", None))
    [line] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
    assert line["update"] is not None and line["update"]["cohostInvite"] is None
    assert line["body"] == "Maria invites you to co-host Winter Junior Camp."


async def test_blocked_invite_posts_nothing(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, _event_id = await _hosted(maria, alex)
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [alex["userId"], maria["userId"]])
    assert await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"]) == {"chats": []}
    assert await db.db.query("SELECT id FROM conversations WHERE kind = 'pair'") == []


async def test_powers_short_arrives_over_api(api: httpx.AsyncClient, database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex)
    await _install_stub(maria, alex, host_id, event_id, "open")
    try:
        out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
        for me, side in ((maria, "sent"), (alex, "received")):
            read = await api.get(f"/v1/threads/{out['chats'][0]}/messages", headers={**await on_the_phone(me), "Idempotency-Key": uuid4().hex})
            assert read.status_code == 200
            [line] = [m for m in read.json()["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
            assert line["update"]["cohostInvite"]["powersShort"] == "See sign-ups, take attendance and message everyone."
            assert line["update"]["cohostInvite"]["side"] == side
    finally:
        await _remove_stub()


async def test_third_coach_sees_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    maria, alex = await _coaches()
    nina = await world.coach("Nina Alvarez")
    host_id, _event_id = await _hosted(maria, alex)
    out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
    read = await api.get(f"/v1/threads/{out['chats'][0]}/messages", headers={**await on_the_phone(nina), "Idempotency-Key": uuid4().hex})
    assert read.status_code != 200


async def test_invite_keeps_earlier_unread(database: db.Db) -> None:
    from app.domains.chat.service.threads import pair_thread

    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex)
    thread_id = await pair_thread(db.db, maria["userId"], alex["userId"])
    for i in range(3):
        await db.db.query(
            "INSERT INTO messages (id, conversation_id, body, kind, sender_user_id) VALUES ($1, $2, 'hey', 'text', $3)",
            [f"msg_unread{i}", thread_id, alex["userId"]],
        )
    await _install_stub(maria, alex, host_id, event_id, "open")
    try:
        out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
        assert out["chats"] == [thread_id]
        for me, want in ((maria, 3), (alex, 1)):
            mine = await list_threads(db.db, me)
            [thread] = [t for t in mine if t["id"] == thread_id]
            assert thread["unread"] == want
    finally:
        await _remove_stub()


async def test_reversed_direct_wins_with_own_sentences(database: db.Db) -> None:
    from app.domains.chat.service.threads import pair_thread

    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex, title="Winter Doubles Clinic")
    await db.db.query("UPDATE events SET kind = 'match' WHERE id = $1", [event_id])
    await pair_thread(db.db, maria["userId"], alex["userId"])
    own = "cnv_revown1"
    await db.db.query(
        "INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ($1, $2, 'direct', $3, 'x')",
        [own, maria["providerId"], alex["userId"]],
    )
    await db.db.query(
        "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)",
        [own, maria["userId"], alex["userId"]],
    )
    await db.db.query(
        "INSERT INTO messages (id, conversation_id, body, kind, sender_user_id) VALUES ($1, $2, 'old', 'text', $3)",
        ["msg_old1", own, maria["userId"]],
    )
    await db.db.query("UPDATE conversations SET last_message_at = now() - interval '2 days' WHERE id = $1", [own])
    await db.db.query("UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1", [own])
    other = "cnv_revother1"
    await db.db.query(
        "INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ($1, $2, 'direct', $3, 'x')",
        [other, alex["providerId"], maria["userId"]],
    )
    await db.db.query(
        "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)",
        [other, alex["userId"], maria["userId"]],
    )
    for i in range(7):
        await db.db.query(
            "INSERT INTO messages (id, conversation_id, body, kind, sender_user_id) VALUES ($1, $2, 'hey', 'text', $3)",
            [f"msg_rev{i}", other, maria["userId"]],
        )
    await db.db.query("UPDATE conversations SET last_message_at = now() WHERE id = $1", [other])
    await _install_stub(maria, alex, host_id, event_id, "open", "match")
    try:
        out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
        assert out["chats"] == [other]
        for me, want in (
            (maria, "You invited Alex to co-host Winter Doubles Clinic."),
            (alex, "Maria invites you to co-host Winter Doubles Clinic."),
        ):
            seen = await list_messages(db.db, me, other, PageRequest(20, "", None))
            [line] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
            assert line["body"] == want
            assert line["update"] is not None and line["update"]["cohostInvite"]["kind"] == "match"
            mine = await list_threads(db.db, me)
            [thread] = [t for t in mine if t["id"] == other]
            assert thread["unread"] == (0 if me == maria else 8)
            assert await unread_count(db.db, me["userId"]) == (0 if me == maria else 8)
    finally:
        await _remove_stub()


async def test_badge_matches_list_unread(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex)
    await _install_stub(maria, alex, host_id, event_id, "open")
    try:
        out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
        for me, want in ((maria, 0), (alex, 1)):
            mine = await list_threads(db.db, me)
            [thread] = [t for t in mine if t["id"] == out["chats"][0]]
            assert thread["unread"] == want
            assert await unread_count(db.db, me["userId"]) == want
    finally:
        await _remove_stub()


async def test_second_post_in_newer_chat_adds_nothing(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, _event_id = await _hosted(maria, alex)
    first = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
    await db.db.query("UPDATE conversations SET last_message_at = now() - interval '1 hour' WHERE id = $1", [first["chats"][0]])
    newer = "cnv_newer1"
    await db.db.query(
        "INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ($1, $2, 'direct', $3, 'x')",
        [newer, alex["providerId"], maria["userId"]],
    )
    await db.db.query(
        "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)",
        [newer, alex["userId"], maria["userId"]],
    )
    for i in range(7):
        await db.db.query(
            "INSERT INTO messages (id, conversation_id, body, kind, sender_user_id) VALUES ($1, $2, 'hey', 'text', $3)",
            [f"msg_new{i}", newer, maria["userId"]],
        )
    await db.db.query("UPDATE conversations SET last_message_at = now() WHERE id = $1", [newer])
    assert await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"]) == {"chats": []}
    rows = await db.db.query("SELECT conversation_id FROM messages WHERE update_kind = 'cohost_invite'")
    assert sorted(r["conversation_id"] for r in rows) == sorted([first["chats"][0], first["chats"][0]])


async def test_card_goes_to_used_chat(database: db.Db) -> None:
    from app.domains.chat.service.threads import pair_thread

    maria, alex = await _coaches()
    host_id, _event_id = await _hosted(maria, alex)
    used = await pair_thread(db.db, alex["userId"], maria["userId"])
    await db.db.query(
        "INSERT INTO messages (id, conversation_id, body, kind, sender_user_id) VALUES ($1, $2, 'hi', 'text', $3)",
        ["msg_used1", used, maria["userId"]],
    )
    await db.db.query("UPDATE conversations SET last_message_at = now() WHERE id = $1", [used])
    out = await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"])
    assert out["chats"] == [used]


async def test_the_line_follows_a_new_name_and_is_found_by_it(database: db.Db) -> None:
    maria, alex = await _coaches()
    host_id, event_id = await _hosted(maria, alex)
    await _install_stub(maria, alex, host_id, event_id, "open")
    try:
        [chat] = (await post_cohost_invite(db.db, host_id, maria["userId"], alex["userId"]))["chats"]
        rows = await db.db.query("SELECT update_refs AS refs FROM messages WHERE conversation_id = $1 AND update_kind = 'cohost_invite'", [chat])
        want = [{"written": "Maria", "userId": maria["userId"]}, {"written": "Alex", "userId": alex["userId"]}]
        assert [row["refs"] for row in rows] == [{"persons": want}] * 2
        await db.db.query("UPDATE users SET display_name = 'Marisol Lopez' WHERE id = $1", [maria["userId"]])
        await db.db.query("UPDATE users SET display_name = 'Alexander Rivera' WHERE id = $1", [alex["userId"]])
        for me, line in ((alex, "Marisol invites you to co-host Winter Junior Camp."), (maria, "You invited Alexander to co-host Winter Junior Camp.")):
            seen = await list_messages(db.db, me, chat, PageRequest(20, "", None))
            [update] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
            assert update["body"] == line
    finally:
        await _remove_stub()


@pytest.mark.parametrize("renamed", ["inviter", "invitee"])
async def test_two_people_of_one_name_keep_their_own_after_one_changes_it(database: db.Db, renamed: str) -> None:
    first, second = await _coaches("Alex Stone", "Alex Rivera")
    host_id, event_id = await _hosted(first, second)
    await _install_stub(first, second, host_id, event_id, "open")
    try:
        [chat] = (await post_cohost_invite(db.db, host_id, first["userId"], second["userId"]))["chats"]
        who = first if renamed == "inviter" else second
        await db.db.query("UPDATE users SET display_name = 'Bo Newname' WHERE id = $1", [who["userId"]])
        inviter, invitee = ("Bo", "Alex") if renamed == "inviter" else ("Alex", "Bo")
        lines = (
            (second, f"{inviter} invites you to co-host Winter Junior Camp."),
            (first, f"You invited {invitee} to co-host Winter Junior Camp."),
        )
        for me, line in lines:
            seen = await list_messages(db.db, me, chat, PageRequest(20, "", None))
            [update] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
            assert update["body"] == line
    finally:
        await _remove_stub()


@pytest.mark.parametrize("renamed", ["coach", "student"])
async def test_the_link_on_a_name_opens_the_right_alex_after_one_changes_it(database: db.Db, renamed: str) -> None:
    first, second = await _coaches("Alex Stone", "Alex Rivera")
    chat = "cnv_twoalexes1"
    await db.db.query(
        "INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ($1, $2, 'direct', $3, 'x')",
        [chat, first["providerId"], second["userId"]],
    )
    await db.db.query("INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)", [chat, first["userId"], second["userId"]])
    host_id, event_id = await _hosted(first, second)
    await _install_stub(first, second, host_id, event_id, "open")
    try:
        assert (await post_cohost_invite(db.db, host_id, first["userId"], second["userId"]))["chats"] == [chat]
        who = first if renamed == "coach" else second
        await db.db.query("UPDATE users SET display_name = 'Bo Newname' WHERE id = $1", [who["userId"]])
        named = {first["userId"]: "Bo" if renamed == "coach" else "Alex", second["userId"]: "Alex" if renamed == "coach" else "Bo"}
        for me, other in ((first, second), (second, first)):
            seen = await list_messages(db.db, me, chat, PageRequest(20, "", None))
            [update] = [m for m in seen["messages"] if (m["update"] or {}).get("kind") == "cohost_invite"]
            links = {(span["userId"], span["name"]) for span in update["personSpans"] if span["userId"] == other["userId"]}
            assert links == {(other["userId"], named[other["userId"]])}
    finally:
        await _remove_stub()


async def test_every_state_has_its_own_line_and_no_closed_one_invites_again() -> None:
    lines = {
        "open": ("You invited Alex to co-host Winter Doubles Clinic.", "Maria invited you to co-host Winter Doubles Clinic."),
        "waiting": ("Alex accepted the invitation to co-host Winter Doubles Clinic.", "You accepted the invitation to co-host Winter Doubles Clinic."),
        "accepted": ("Alex accepted the invitation to co-host Winter Doubles Clinic.", "You accepted the invitation to co-host Winter Doubles Clinic."),
        "declined": ("Alex declined the invitation to co-host Winter Doubles Clinic.", "You declined the invitation to co-host Winter Doubles Clinic."),
        "withdrawn": ("You took back the invitation to co-host Winter Doubles Clinic.", "Maria took back the invitation to co-host Winter Doubles Clinic."),
        "denied": ("You didn\u2019t approve Alex as co-host of Winter Doubles Clinic.", "Maria didn\u2019t approve you as co-host of Winter Doubles Clinic."),
        "taken_off": ("You took Alex off as co-host of Winter Doubles Clinic.", "Maria took you off as co-host of Winter Doubles Clinic."),
        "left": ("Alex left as co-host of Winter Doubles Clinic.", "You left as co-host of Winter Doubles Clinic."),
        "event_cancelled": ("Winter Doubles Clinic was cancelled.", "Winter Doubles Clinic was cancelled."),
        "ended": ("The invitation to co-host Winter Doubles Clinic is closed.", "The invitation to co-host Winter Doubles Clinic is closed."),
    }
    assert set(lines) == set(get_args(CohostCardState))
    for state, (to_maria, to_alex) in lines.items():
        card = {
            "title": "Winter Doubles Clinic",
            "state": state,
            "inviter": {"userId": "usr_maria", "name": "Maria Lopez"},
            "invitee": {"userId": "usr_alex", "name": "Alex Rivera"},
        }
        assert (cohost_list_line(card, "usr_maria"), cohost_list_line(card, "usr_alex")) == (to_maria, to_alex)
        assert cohost_list_line(card, "usr_nina") is None
