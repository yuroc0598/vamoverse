from __future__ import annotations

import httpx
import pytest

from app.core import db
from app.domains.chat.service import class_mode
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_class_chats import THREADS, _book, _modes, _new, _series, _sessions, _threads


async def _class(api: httpx.AsyncClient) -> dict:
    coach, maya, sam = await world.coach(), await world.player("Maya Chen"), await world.player("Sam Park")
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", 2)
    sessions = [s["id"] for s in await _sessions(offering_id)]
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    chats = await _threads(offering_id)
    people = {"coach": await on_the_phone(coach), "maya": await on_the_phone(maya), "sam": await on_the_phone(sam)}
    await _book(api, people["maya"], sessions[0])
    await _book(api, people["sam"], sessions[1])
    at = {**people, "general": chats["series"], "first": chats[sessions[0]], "second": chats[sessions[1]], "title": made["offering"]["title"]}
    for chat, text in ((at["general"], "Hello all"), (at["first"], "Hello Maya"), (at["second"], "Hello Sam")):
        await _write(api, at, "coach", chat, text)
    return at


async def _write(api: httpx.AsyncClient, at: dict, who: str, chat: str, text: str) -> None:
    sent = await api.post(f"{THREADS}/{chat}/messages", headers=_new(at[who]), json={"body": text})
    assert sent.status_code == 201, sent.text[:300]


async def _rows(api: httpx.AsyncClient, at: dict, who: str) -> list[tuple[str, str, str]]:
    seen = await api.get(THREADS, headers=at[who])
    assert seen.status_code == 200, seen.text[:300]
    return [(t["id"], t["title"], t["lastMessage"]) for t in seen.json()["items"] if t["kind"] == "offering"]


async def _delete(api: httpx.AsyncClient, at: dict, who: str) -> None:
    [(row, _, _)] = await _rows(api, at, who)
    gone = await api.post(f"{THREADS}/{row}/hide", headers=_new(at[who]), json={})
    assert gone.status_code == 204, gone.text[:300]


@pytest.mark.parametrize(("who", "writer", "chat"), [("coach", "sam", "second"), ("sam", "coach", "second"), ("maya", "coach", "general")])
async def test_a_deleted_class_leaves_the_list_and_comes_back_as_itself(api: httpx.AsyncClient, who: str, writer: str, chat: str) -> None:
    at = await _class(api)
    assert [row[:2] for row in await _rows(api, at, who)] == [(at["general"], at["title"])]
    others = {name: await _rows(api, at, name) for name in ("coach", "maya", "sam") if name != who}
    await _delete(api, at, who)
    assert await _rows(api, at, who) == []
    assert {name: await _rows(api, at, name) for name in others} == others
    await _write(api, at, writer, at[chat], "See you there")
    assert await _rows(api, at, who) == [(at["general"], at["title"], "See you there")]


async def test_general_chat_reaches_everybody_after_the_class_was_deleted(api: httpx.AsyncClient) -> None:
    at = await _class(api)
    await _delete(api, at, "coach")
    await _write(api, at, "sam", at["second"], "Can I come late?")
    [(general, _, _)] = await _rows(api, at, "coach")
    await _write(api, at, "coach", general, "For the whole class")
    for who in ("maya", "sam"):
        seen = (await api.get(f"{THREADS}/{at['general']}/messages", headers=at[who])).json()
        assert [m["body"] for m in seen["messages"] if m["kind"] == "text"][-1] == "For the whole class"
        assert (await _rows(api, at, who))[0][0] == at["general"]


async def test_a_class_deleted_before_this_has_its_name_and_general_chat_again(api: httpx.AsyncClient) -> None:
    at = await _class(api)
    await db.db.query("UPDATE conversation_members SET hidden_at = clock_timestamp() WHERE conversation_id = $1", [at["general"]])
    for who in ("coach", "maya", "sam"):
        assert [row[:2] for row in await _rows(api, at, who)] == [(at["general"], at["title"])]


async def test_deleting_one_dates_chat_leaves_the_others(api: httpx.AsyncClient) -> None:
    at = await _class(api)
    assert (await api.post(f"{THREADS}/{at['first']}/hide", headers=_new(at["coach"]), json={})).status_code == 204
    rows = await db.db.query("SELECT conversation_id AS id FROM conversation_members WHERE hidden_at IS NOT NULL")
    assert [r["id"] for r in rows] == [at["first"]]
