from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service.mentions import mention_ref
from app.domains.chat.service.message_details import unread_count
from tests import world
from tests.api.people import on_the_phone, refusal

_MISSING = object()


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _world(api: httpx.AsyncClient, names: tuple[str, ...] = ("Maya Chen", "Sam Okafor", "Olive Quinn", "Dana Cruz")) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    members = [await world.player(name) for name in names]
    await world.lesson(coach, title="Clinic", audience="all", capacity=10)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in members:
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    thread = (await api.post("/v1/threads", headers=_once(await on_the_phone(coach)), json={"sessionId": session["id"]})).json()["threadId"]
    return {"coach": coach, "members": members, "thread": thread}


async def _send(api: httpx.AsyncClient, sender: dict, thread: str, body: str, mentions: object = _MISSING, spans: object = _MISSING) -> httpx.Response:
    payload: dict = {"body": body}
    if mentions is not _MISSING:
        payload["mentions"] = mentions
    if spans is not _MISSING:
        payload["mentionSpans"] = spans
    return await api.post(f"/v1/threads/{thread}/messages", headers=_once(await on_the_phone(sender)), json=payload)


async def _seen(api: httpx.AsyncClient, viewer: dict, thread: str, message_id: str) -> dict:
    read = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(viewer))
    assert read.status_code == 200, read.text[:200]
    return next(m for m in read.json()["messages"] if m["id"] == message_id)


async def _labels(api: httpx.AsyncClient, viewer: dict, thread: str) -> dict[str, str]:
    members = await api.get(f"/v1/threads/{thread}/members", headers=await on_the_phone(viewer), params={"mentionPicker": True})
    assert members.status_code == 200, members.text[:200]
    return {m["mention"]: m["label"] for m in members.json()["members"] if m.get("mention")}


async def _label(api: httpx.AsyncClient, viewer: dict, target: dict, thread: str) -> str:
    return (await _labels(api, viewer, thread))[mention_ref(thread, viewer["userId"], target["userId"])]


async def _two(api: httpx.AsyncClient, w: dict) -> dict:
    sam = w["members"][1]
    maya_ref = mention_ref(w["thread"], sam["userId"], w["members"][0]["userId"])
    olive_ref = mention_ref(w["thread"], sam["userId"], w["members"][2]["userId"])
    body = "Hi @member and @member and @member"
    sent = await _send(
        api,
        sam,
        w["thread"],
        body,
        mentions=[maya_ref, olive_ref],
        spans=[{"ref": maya_ref, "start": 3, "end": 10}, {"ref": olive_ref, "start": 27, "end": 34}],
    )
    assert sent.status_code == 201, sent.text[:200]
    return {"id": sent.json()["id"], "body": body, "maya_ref": maya_ref, "olive_ref": olive_ref}


async def test_a_member_named_twice_is_told_once_and_shown_twice(api: httpx.AsyncClient) -> None:
    w = await _world(api, ("Maya Chen", "Sam Okafor", "Olive Quinn"))
    coach, sam, olive = w["coach"], w["members"][1], w["members"][2]
    ref = mention_ref(w["thread"], sam["userId"], olive["userId"])
    both = [{"ref": ref, "start": 0, "end": 7}, {"ref": ref, "start": 16, "end": 23}]
    sent = await _send(api, sam, w["thread"], "@member @member @member", mentions=[ref, ref], spans=both)
    assert sent.status_code == 201, sent.text[:200]
    shown = [{"start": 0, "end": 7, "label": "Olive Quinn"}, {"start": 16, "end": 23, "label": "Olive Quinn"}]
    assert (await _seen(api, coach, w["thread"], sent.json()["id"]))["mentionSpans"] == shown
    assert len(await db.db.query("SELECT 1 FROM chat_message_mentions")) == 1
    assert len(await db.db.query("SELECT 1 FROM chat_message_mention_spans")) == 2


async def test_legacy_typed_and_empty_spans_show_no_key(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach, maya, sam = w["coach"], w["members"][0], w["members"][1]
    dana = w["members"][3]
    ref = mention_ref(w["thread"], sam["userId"], maya["userId"])
    legacy = await _send(api, sam, w["thread"], "Hi @member", mentions=[ref])
    assert legacy.status_code == 201, legacy.text[:200]
    typed = await _send(api, sam, w["thread"], "@Maya.Chen @member typed")
    assert typed.status_code == 201, typed.text[:200]
    empty = await _send(api, sam, w["thread"], "plain @member", spans=[])
    assert empty.status_code == 201, empty.text[:200]
    assert "mentionSpans" not in legacy.json()
    for viewer in (coach, maya, dana):
        for mid in (legacy.json()["id"], typed.json()["id"], empty.json()["id"]):
            assert "mentionSpans" not in await _seen(api, viewer, w["thread"], mid)
    assert (await _seen(api, maya, w["thread"], legacy.json()["id"]))["mentionsMe"] is True
    assert await db.db.query("SELECT 1 FROM chat_message_mention_spans") == []


async def test_spans_measured_in_trimmed_utf16_units(api: httpx.AsyncClient) -> None:
    w = await _world(api, ("Maya Chen", "Sam Okafor"))
    coach, maya, sam = w["coach"], w["members"][0], w["members"][1]
    ref = mention_ref(w["thread"], sam["userId"], maya["userId"])
    sent = await _send(api, sam, w["thread"], "  🎾 @member ok  ", mentions=[ref], spans=[{"ref": ref, "start": 3, "end": 10}])
    assert sent.status_code == 201, sent.text[:200]
    [row] = await db.db.query("SELECT body FROM messages WHERE id = $1", [sent.json()["id"]])
    assert row["body"] == "🎾 @member ok"
    assert (await _seen(api, coach, w["thread"], sent.json()["id"]))["mentionSpans"] == [{"start": 3, "end": 10, "label": "Maya Chen"}]
    [before] = await db.db.query("SELECT count(*) AS n FROM messages WHERE conversation_id = $1", [w["thread"]])
    bad = await _send(api, sam, w["thread"], "  🎾 @member ok  ", mentions=[ref], spans=[{"ref": ref, "start": 5, "end": 12}])
    assert refusal(bad) == (422, "invalid_input", "mention_invalid"), bad.text[:200]
    [after] = await db.db.query("SELECT count(*) AS n FROM messages WHERE conversation_id = $1", [w["thread"]])
    assert after == before


async def test_direct_chat_refuses_spans_but_accepts_empty_list(api: httpx.AsyncClient) -> None:
    w = await _world(api, ("Maya Chen",))
    coach, maya = w["coach"], w["members"][0]
    direct = (await api.post("/v1/threads", headers=_once(await on_the_phone(maya)), json={"providerId": coach["providerId"]})).json()["threadId"]
    ref = mention_ref(direct, coach["userId"], maya["userId"])
    span = [{"ref": ref, "start": 0, "end": 7}]
    for payload in ({"mentions": [ref], "mentionSpans": span}, {"mentionSpans": span}, {"mentionSpans": None}, {"mentionSpans": {}}, {"mentionSpans": "x"}):
        res = await api.post(f"/v1/threads/{direct}/messages", headers=_once(await on_the_phone(coach)), json={"body": "@member", **payload})
        assert refusal(res) == (422, "invalid_input", "mention_invalid"), str(payload)
    sent = await api.post(f"/v1/threads/{direct}/messages", headers=_once(await on_the_phone(coach)), json={"body": "@member", "mentionSpans": []})
    assert sent.status_code == 201, sent.text[:200]
    assert "mentionSpans" not in sent.json()
    group_ref = mention_ref(w["thread"], coach["userId"], maya["userId"])
    far = await _send(api, coach, w["thread"], "@member", mentions=[group_ref], spans=[{"ref": group_ref, "start": 0, "end": 14}])
    assert refusal(far) == (422, "invalid_input", "mention_invalid"), far.text[:200]
    assert await db.db.query("SELECT 1 FROM chat_message_mention_spans") == []


async def test_spans_hidden_from_readers_without_access(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach, maya, sam, olive, dana = w["coach"], *w["members"]
    sent = await _two(api, w)
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dana["userId"], maya["userId"]])
    assert (await _seen(api, dana, w["thread"], sent["id"]))["mentionSpans"] == [{"start": 27, "end": 34, "label": await _label(api, dana, olive, w["thread"])}]
    assert (await _seen(api, maya, w["thread"], sent["id"]))["mentionSpans"] == [
        {"start": 3, "end": 10, "label": "Me"},
        {"start": 27, "end": 34, "label": await _label(api, maya, olive, w["thread"])},
    ]
    await db.db.query("UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2", [w["thread"], olive["userId"]])
    assert (await _seen(api, coach, w["thread"], sent["id"]))["mentionSpans"] == [{"start": 3, "end": 10, "label": "Maya Chen"}]
    await db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [maya["userId"]])
    assert "mentionSpans" not in await _seen(api, coach, w["thread"], sent["id"])
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [coach["providerId"], sam["userId"]])
    assert "mentionSpans" not in await _seen(api, coach, w["thread"], sent["id"])


async def test_span_shifted_off_text_is_omitted(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = w["coach"]
    sent = await _two(api, w)
    await db.db.query(
        "UPDATE chat_message_mention_spans SET start_offset = start_offset + 1, end_offset = end_offset + 1 WHERE message_id = $1 AND ordinal = 0",
        [sent["id"]],
    )
    assert (await _seen(api, coach, w["thread"], sent["id"]))["mentionSpans"] == [{"start": 27, "end": 34, "label": "Olive Quinn"}]


async def test_pin_labels_each_reader_from_source(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach, maya, _sam, olive, dana = w["coach"], *w["members"]
    sent = await _two(api, w)
    pinned = await api.post(f"/v1/threads/{w['thread']}/pinned-messages", headers=_once(await on_the_phone(coach)), json={"messageId": sent["id"]})
    assert pinned.status_code == 200, pinned.text[:200]
    [item] = pinned.json()["pins"]["items"]
    assert item["kind"] == "message" and item["jump"] == {"messageId": sent["id"]}
    assert item["mentionSpans"] == [{"start": 3, "end": 10, "label": "Maya Chen"}, {"start": 27, "end": 34, "label": "Olive Quinn"}]
    details = await api.get(f"/v1/threads/{w['thread']}/details", headers=await on_the_phone(coach))
    assert details.status_code == 200, details.text[:200]
    assert len(details.json()["pins"]["items"][0]["mentionSpans"]) == 2
    recs = await api.get(f"/v1/threads/{w['thread']}/records", headers=await on_the_phone(dana), params={"which": "pins"})
    assert recs.status_code == 200, recs.text[:200]
    [dana_item] = recs.json()["items"]
    assert dana_item["mentionSpans"] == [
        {"start": 3, "end": 10, "label": await _label(api, dana, maya, w["thread"])},
        {"start": 27, "end": 34, "label": await _label(api, dana, olive, w["thread"])},
    ]
    assert "Maya" not in recs.text and "Olive" not in recs.text
    seen = await api.get(f"/v1/threads/{w['thread']}/records", headers=await on_the_phone(maya), params={"which": "pins"})
    assert seen.json()["items"][0]["mentionSpans"][0] == {"start": 3, "end": 10, "label": "Me"}
    secrets = [sent["maya_ref"], sent["olive_ref"], maya["userId"], olive["userId"]]
    assert all(secret not in pinned.text + details.text + recs.text + seen.text for secret in secrets)
    assert len(await db.db.query("SELECT 1 FROM chat_message_mentions")) == 2


async def test_pin_labels_omitted_when_source_changed_or_denied(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach, maya, _sam, olive, dana = w["coach"], *w["members"]
    sent = await _two(api, w)
    pinned = await api.post(f"/v1/threads/{w['thread']}/pinned-messages", headers=_once(await on_the_phone(coach)), json={"messageId": sent["id"]})
    assert pinned.status_code == 200, pinned.text[:200]

    async def _pin() -> dict:
        recs = await api.get(f"/v1/threads/{w['thread']}/records", headers=await on_the_phone(coach), params={"which": "pins"})
        assert recs.status_code == 200, recs.text[:200]
        return recs.json()["items"][0]

    await db.db.query("UPDATE messages SET body = 'Hi @member and @member and @membeR' WHERE id = $1", [sent["id"]])
    assert "mentionSpans" not in await _pin()
    await db.db.query("UPDATE messages SET body = 'Hi @member and @member and @member' WHERE id = $1", [sent["id"]])
    assert len((await _pin())["mentionSpans"]) == 2
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dana["userId"], olive["userId"]])
    recs = await api.get(f"/v1/threads/{w['thread']}/records", headers=await on_the_phone(dana), params={"which": "pins"})
    assert recs.json()["items"][0]["mentionSpans"] == [{"start": 3, "end": 10, "label": await _label(api, dana, maya, w["thread"])}]


async def test_announcements_and_plain_pins_carry_no_spans(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach, maya, sam = w["coach"], w["members"][0], w["members"][1]
    plain = await _send(api, sam, w["thread"], "see @member ok")
    assert plain.status_code == 201, plain.text[:200]
    pinned = await api.post(f"/v1/threads/{w['thread']}/pinned-messages", headers=_once(await on_the_phone(coach)), json={"messageId": plain.json()["id"]})
    assert pinned.status_code == 200, pinned.text[:200]
    announced = await api.post(f"/v1/threads/{w['thread']}/announcements", headers=_once(await on_the_phone(coach)), json={"body": "Hello @member all"})
    assert announced.status_code == 201, announced.text[:200]
    pins = await api.get(f"/v1/threads/{w['thread']}/records", headers=await on_the_phone(coach), params={"which": "pins"})
    notes = await api.get(f"/v1/threads/{w['thread']}/records", headers=await on_the_phone(maya), params={"which": "announcements"})
    items = [*announced.json()["pins"]["items"], *pins.json()["items"], *notes.json()["items"]]
    assert len(items) >= 4
    assert all("mentionSpans" not in item for item in items)


async def test_non_array_spans_refused_without_writes(api: httpx.AsyncClient) -> None:
    w = await _world(api, ("Maya Chen", "Sam Okafor"))
    sam, maya = w["members"][1], w["members"][0]
    ref = mention_ref(w["thread"], sam["userId"], maya["userId"])

    async def _counts() -> tuple:
        out = []
        for table in ("messages", "chat_message_mentions", "chat_message_mention_spans", "notifications"):
            [row] = await db.db.query(f"SELECT count(*) AS n FROM {table}")
            out.append(row["n"])
        return tuple(out)

    before = await _counts()
    bads = [None, {}, "x", 7, True, {"length": 1, "0": {"ref": ref, "start": 0, "end": 7}}]
    for bad in bads:
        res = await _send(api, sam, w["thread"], "@member", mentions=[ref], spans=bad)
        assert refusal(res) == (422, "invalid_input", "mention_invalid"), repr(bad)
    assert await _counts() == before


async def test_all_tier_mention_sends_single_notification(api: httpx.AsyncClient) -> None:
    w = await _world(api, ("Maya Chen", "Sam Okafor"))
    maya, sam = w["members"][0], w["members"][1]
    ref = mention_ref(w["thread"], sam["userId"], maya["userId"])
    sent = await _send(api, sam, w["thread"], "Maya, hi", mentions=[ref])
    assert sent.status_code == 201, sent.text[:200]
    rows = await db.db.query(
        "SELECT kind, email_status, sms_status, push_status FROM notifications "
        "WHERE user_id = $1 AND kind IN ('message.new', 'message.broadcast') ORDER BY created_at",
        [maya["userId"]],
    )
    assert [dict(row) for row in rows] == [{"kind": "message.new", "email_status": "sent", "sms_status": "skipped", "push_status": "skipped"}]


async def test_deleted_message_drops_mention_and_badge(api: httpx.AsyncClient) -> None:
    w = await _world(api, ("Maya Chen", "Sam Okafor", "Olive Quinn"))
    sam, olive = w["members"][1], w["members"][2]
    tier = await api.patch(f"/v1/threads/{w['thread']}/notifications", headers=await on_the_phone(olive), json={"tier": "mentions"})
    assert tier.status_code == 200, tier.text[:200]
    await db.db.query("UPDATE conversation_members SET last_read_at = now(), marked_unread = false WHERE user_id = $1", [olive["userId"]])
    ref = mention_ref(w["thread"], sam["userId"], olive["userId"])
    sent = await _send(api, sam, w["thread"], "Olive, you there?", mentions=[ref])
    assert sent.status_code == 201, sent.text[:200]
    assert await unread_count(db.db, olive["userId"]) == 1
    assert len(await db.db.query("SELECT 1 FROM chat_message_mentions")) == 1
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1 AND body = 'Olive, you there?'", [w["thread"]])
    assert await db.db.query("SELECT mentioned_user_id, message_id FROM chat_message_mentions") == []
    assert await unread_count(db.db, olive["userId"]) == 0
