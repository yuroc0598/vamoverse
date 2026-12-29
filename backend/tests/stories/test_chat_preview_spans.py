from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service.mentions import mention_ref
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    names = ["Maya Chen", "Sam Okafor", "Olive Quinn", "Dana Cruz"]
    members = [await world.player(name) for name in names]
    await world.lesson(coach, title="Clinic", audience="all", capacity=10)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in members:
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"sessionId": session["id"]})).json()["threadId"]
    return {
        "coach": coach,
        "members": members,
        "maya": members[0],
        "sam": members[1],
        "olive": members[2],
        "dana": members[3],
        "coach_phone": coach_phone,
        "thread": thread,
    }


async def _refs_for(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> dict[str, str]:
    members = await api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(viewer))
    assert members.status_code == 200, members.text[:200]
    return {m["label"]: m["mention"] for m in members.json()["members"] if m.get("mention")}


async def _row(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> dict:
    listed = await api.get("/v1/threads", headers=await on_the_phone(viewer))
    assert listed.status_code == 200, listed.text[:200]
    return next(t for t in listed.json()["items"] if t["id"] == thread_id)


async def test_preview_spans_viewer_aware_with_me_for_reader(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    maya_ref = mention_ref(w["thread"], w["sam"]["userId"], w["maya"]["userId"])
    olive_ref = mention_ref(w["thread"], w["sam"]["userId"], w["olive"]["userId"])
    body = "Hi @member and @member and @member"
    maya_at, olive_at = body.index("@member"), body.rindex("@member")
    sent = await api.post(
        f"/v1/threads/{w['thread']}/messages",
        headers=_once(await on_the_phone(w["sam"])),
        json={
            "body": body,
            "mentions": [maya_ref, olive_ref],
            "mentionSpans": [
                {"ref": maya_ref, "start": maya_at, "end": maya_at + 7},
                {"ref": olive_ref, "start": olive_at, "end": olive_at + 7},
            ],
        },
    )
    assert sent.status_code == 201, sent.text[:200]
    as_coach = await _row(api, w["coach"], w["thread"])
    assert as_coach["lastMessage"] == body
    assert as_coach["mentionSpans"] == [
        {"start": maya_at, "end": maya_at + 7, "label": "Maya Chen"},
        {"start": olive_at, "end": olive_at + 7, "label": "Olive Quinn"},
    ]
    as_dana = await _row(api, w["dana"], w["thread"])
    assert len(as_dana["mentionSpans"]) == 2
    assert "Maya" not in str(as_dana["mentionSpans"]) and "Olive" not in str(as_dana["mentionSpans"])
    as_maya = await _row(api, w["maya"], w["thread"])
    assert as_maya["mentionSpans"] == [
        {"start": maya_at, "end": maya_at + 7, "label": "Me"},
        {"start": olive_at, "end": olive_at + 7, "label": as_dana["mentionSpans"][1]["label"]},
    ]


async def test_preview_omits_spans_key_without_mentions(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    sent = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(await on_the_phone(w["sam"])), json={"body": "plain hello"})
    assert sent.status_code == 201, sent.text[:200]
    row = await _row(api, w["dana"], w["thread"])
    assert row["lastMessage"] == "plain hello"
    assert "mentionSpans" not in row
