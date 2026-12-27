from typing import Any

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_view_cancelled_day import _buttons, _camp, _cancel, _signed_up

NEWS = "Bring water on Tuesday"


async def _get(api: httpx.AsyncClient, person: Any, path: str) -> httpx.Response:
    return await api.get(f"/v1{path}", headers=await on_the_phone(person))


async def _row(api: httpx.AsyncClient, person: Any) -> Any:
    rows = [row for row in (await _get(api, person, "/threads")).json()["items"] if row["kind"] == "event"]
    return rows[0] if rows else None


async def _unread(api: httpx.AsyncClient, person: Any) -> int:
    rows = (await _get(api, person, "/threads")).json()["items"]
    badge = (await _get(api, person, "/auth/session")).json()["chatBadge"]["unread"]
    assert badge == sum(row["unread"] for row in rows if not row["muted"])
    return sum(row["unread"] for row in rows if row["kind"] == "event")


async def _texts(api: httpx.AsyncClient, person: Any, room: str) -> list[str]:
    seen = await _get(api, person, f"/threads/{room}/messages")
    assert seen.status_code == 200, seen.text[:300]
    return [message["body"] for message in seen.json()["messages"]]


async def _say(api: httpx.AsyncClient, person: Any, room: str, body: str) -> httpx.Response:
    return await api.post(f"/v1/threads/{room}/messages", headers=keyed(await on_the_phone(person)), json={"body": body})


async def _two_families() -> tuple[Any, Any, dict[str, str], Any, Any, str]:
    teacher, made, days = await _camp()
    dave, sarah = await world.player("Dave Kim"), await world.player("Sarah Patel")
    noah = await world.junior(dave, "Noah Kim", 2015)
    noahs = await _signed_up(dave, made, noah["id"], [days["monday"]])
    await _signed_up(sarah, made)
    return teacher, made, days, dave, sarah, noahs


async def test_the_family_reads_up_to_the_line_and_nothing_after_it(api: httpx.AsyncClient) -> None:
    teacher, made, days, dave, sarah, noahs = await _two_families()
    room = (await _row(api, dave))["id"]
    assert (await _say(api, teacher, room, "See you Monday")).status_code == 201
    await _cancel(api, teacher, made, days["monday"])
    before = await _row(api, dave)
    assert await _unread(api, dave) == 2
    said = await _say(api, teacher, room, NEWS)
    assert said.status_code == 201, said.text[:300]

    after = await _row(api, dave)
    assert after == before
    assert after["lastMessage"].startswith("Alex cancelled Winter Junior Camp on ") and after["photoTiles"] == []
    assert await _unread(api, dave) == 2
    assert await _texts(api, dave, room) == ["See you Monday", after["lastMessage"]]
    assert await _buttons(api, dave) == [{"label": "View day", "path": f"/r/{noahs}?day={days['monday']}"}]
    newest = (await _get(api, dave, f"/threads/{room}/messages?limit=1")).json()
    assert [message["body"] for message in newest["messages"]] == [after["lastMessage"]]
    thread = newest["thread"]
    assert (thread["players"], thread["dates"], thread["pins"], thread["nextOccurrenceSessionId"]) == (None, [], [], None)
    assert NEWS not in str(newest) + str((await _get(api, dave, "/threads")).json())

    assert await _texts(api, sarah, room) == ["See you Monday", after["lastMessage"], NEWS]
    assert ((await _row(api, sarah))["lastMessage"], await _unread(api, sarah)) == (NEWS, 3)
    told = await db.db.query("SELECT user_id FROM notifications WHERE dedupe_key LIKE $1", [f"msg:{said.json()['id']}:%"])
    assert [row["user_id"] for row in told] == [sarah["userId"]]


async def test_reading_it_clears_the_number_and_the_family_may_put_it_away(api: httpx.AsyncClient) -> None:
    teacher, made, days, dave, _, _ = await _two_families()
    room = (await _row(api, dave))["id"]
    await _cancel(api, teacher, made, days["monday"])
    me = await on_the_phone(dave)
    line = (await _get(api, dave, f"/threads/{room}/messages")).json()["messages"][-1]
    assert await _unread(api, dave) == 1
    assert (await api.put(f"/v1/threads/{room}/read-position", headers=me, json={"throughMessageId": line["id"]})).is_success
    await _say(api, teacher, room, NEWS)
    assert await _unread(api, dave) == 0
    assert (await api.put(f"/v1/threads/{room}/unread", headers=me, json={"unread": True})).is_success
    assert await _unread(api, dave) == 1
    assert (await api.put(f"/v1/threads/{room}/pin", headers=me)).is_success
    assert (await api.put(f"/v1/threads/{room}/muted", headers=me, json={"muted": True})).is_success
    row = await _row(api, dave)
    assert (row["pinned"], row["muted"], await _unread(api, dave)) == (True, True, 1)
    gone = await api.post(f"/v1/threads/{room}/hide", headers=keyed(me), json={})
    assert gone.is_success, gone.text[:300]
    await _say(api, teacher, room, NEWS)
    assert await _row(api, dave) is None


async def test_the_family_is_no_member_any_more(api: httpx.AsyncClient) -> None:
    teacher, made, days, dave, sarah, _ = await _two_families()
    room = (await _row(api, dave))["id"]
    said = (await _say(api, teacher, room, "See you Monday")).json()["id"]
    before = (await _get(api, teacher, f"/threads/{room}/members")).json()["members"]
    await _cancel(api, teacher, made, days["monday"])

    seen = (await _get(api, dave, f"/threads/{room}/messages")).json()
    assert (seen["thread"]["cantSend"], seen["thread"]["cantSendReason"]) == ("This chat is archived.", "archived")
    assert not seen["thread"]["canReportGroup"]
    assert not any(message["can"][act] for message in seen["messages"] for act in ("quote", "react", "edit", "delete", "pin"))
    assert (await _say(api, dave, room, "Is there another day?")).status_code == 404
    liked = await api.put(f"/v1/threads/{room}/messages/{said}/reaction", headers=await on_the_phone(dave), json={"emoji": "👍"})
    assert liked.status_code == 404
    assert (await _get(api, dave, f"/threads/{room}/details")).status_code == 404
    assert (await _get(api, dave, f"/threads/{room}/dates")).status_code == 404
    own = (await _get(api, dave, f"/threads/{room}/members")).json()
    assert (own["members"], own["canLeave"], own["canReportGroup"]) == ([], False, False)
    assert (await _get(api, dave, f"/threads/{room}/members?mentionPicker=true")).json()["members"] == []

    after = (await _get(api, teacher, f"/threads/{room}/members")).json()["members"]
    assert (len(before), len(after)) == (3, 2) and "Dave" not in str(after)
    assert (await _get(api, sarah, f"/threads/{room}/messages")).json()["thread"]["players"] == 1
    assert await _texts(api, teacher, room) == ["See you Monday", (await _row(api, teacher))["lastMessage"]]


async def test_a_family_that_had_left_before_sees_no_chat(api: httpx.AsyncClient) -> None:
    teacher, made, days, dave, sarah, noahs = await _two_families()
    room = (await _row(api, dave))["id"]
    left = await api.post(f"/v1/registrations/{noahs}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert left.is_success, left.text[:300]
    await _cancel(api, teacher, made, days["monday"])
    assert await _row(api, dave) is None and await _unread(api, dave) == 0
    assert (await _get(api, dave, f"/threads/{room}/messages")).status_code == 404
    assert await _row(api, sarah) is not None


async def test_a_child_the_coach_took_out_before_brings_no_chat(api: httpx.AsyncClient) -> None:
    teacher, made, days, dave, _, noahs = await _two_families()
    room = (await _row(api, dave))["id"]
    out = await api.post(f"/v1/host/registrations/{noahs}/remove", headers=keyed(await on_the_phone(teacher)), json={"refund": "full"})
    assert out.is_success, out.text[:300]
    await _cancel(api, teacher, made, days["monday"])
    assert await _row(api, dave) is None
    assert (await _get(api, dave, f"/threads/{room}/messages")).status_code == 404


async def test_signing_up_again_brings_the_ordinary_chat_back(api: httpx.AsyncClient) -> None:
    teacher, made, days, dave, _, noahs = await _two_families()
    room = (await _row(api, dave))["id"]
    await _cancel(api, teacher, made, days["monday"])
    await _say(api, teacher, room, NEWS)
    assert NEWS not in await _texts(api, dave, room)
    leo = await world.junior(dave, "Leo Kim", 2016)
    await _signed_up(dave, made, leo["id"], [days["morning"]])
    row = await _row(api, dave)
    assert (row["lastMessage"], await _texts(api, dave, room)) == (NEWS, [(await _texts(api, dave, room))[0], NEWS])
    assert (await _say(api, dave, room, "Leo is in")).status_code == 201
    assert (await _get(api, dave, f"/threads/{room}/details")).status_code == 200
    assert "Dave" in str((await _get(api, teacher, f"/threads/{room}/members")).json())
    assert await _buttons(api, dave) == [{"label": "View day", "path": f"/r/{noahs}?day={days['monday']}"}]


async def test_a_second_child_still_in_keeps_the_ordinary_chat_until_it_leaves(api: httpx.AsyncClient) -> None:
    teacher, made, days, dave, _, _ = await _two_families()
    leo = await world.junior(dave, "Leo Kim", 2016)
    leos = await _signed_up(dave, made, leo["id"], [days["morning"]])
    room = (await _row(api, dave))["id"]
    await _cancel(api, teacher, made, days["monday"])
    await _say(api, teacher, room, NEWS)
    assert (await _texts(api, dave, room))[-1] == NEWS
    assert (await _say(api, dave, room, "Leo is still in")).status_code == 201
    left = await api.post(f"/v1/registrations/{leos}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert left.is_success, left.text[:300]
    assert await _row(api, dave) is None


async def test_calling_off_the_whole_camp_later_opens_nothing_more(api: httpx.AsyncClient) -> None:
    teacher, made, days, dave, sarah, _ = await _two_families()
    room = (await _row(api, dave))["id"]
    await _cancel(api, teacher, made, days["monday"])
    before = await _texts(api, dave, room)
    await _say(api, teacher, room, NEWS)
    over = await api.post(f"/v1/host/events/{made['event']['id']}/cancel", headers=keyed(await on_the_phone(teacher)), json={"reasonKey": "weather"})
    assert over.is_success, over.text[:300]
    assert await _texts(api, dave, room) == before
    assert (await _row(api, dave))["lastMessage"] == before[-1]
    assert len(await _texts(api, sarah, room)) == 2
