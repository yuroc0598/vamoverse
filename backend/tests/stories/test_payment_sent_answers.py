import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _paid_world(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query(
        "UPDATE providers SET safety_status = 'verified', takes_cash = true, venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]]
    )
    coach = await on_the_phone(teacher)
    dave = await world.player("Dave Kim")
    lesson = await world.lesson(teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["cash", "venmo"], audience="adults")
    session = await help.session_id(lesson["offering"]["id"])
    await help.shift(session, 2)
    tid = (await api.post("/v1/threads", headers=coach, json={"playerId": await help.player_id(dave["userId"])})).json().get("threadId")
    if tid is None:
        [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
        await api.post("/v1/me/coaches", headers=await on_the_phone(dave), json={"code": code["code"]})
        tid = (await api.post("/v1/threads", headers=coach, json={"playerId": await help.player_id(dave["userId"])})).json()["threadId"]
    booking = (await help.book(api, dave, session, method="cash"))["booking"]
    sent = await api.post(f"/v1/bookings/{booking['id']}/mark-sent", headers=await on_the_phone(dave), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    return {"teacher": teacher, "coach": coach, "dave": dave, "booking": booking, "thread": tid}


async def _updates(api: httpx.AsyncClient, headers, thread_id: str) -> list:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert seen.status_code == 200, seen.text[:300]
    return [m["update"] for m in seen.json()["messages"] if (m.get("update") or {}).get("kind") == "payment_sent"]


async def test_payment_sent_answers_inline_for_coach_and_payer(api: httpx.AsyncClient) -> None:
    found = await _paid_world(api)
    assert await _updates(api, found["coach"], found["thread"]) == [
        {
            "kind": "payment_sent",
            "title": "Payment",
            "detail": None,
            "bookingId": found["booking"]["id"],
            "registrationId": None,
            "paymentId": None,
            "inviteState": None,
            "inviteKind": None,
            "invite": None,
            "change": None,
            "join": None,
            "lessonRequest": None,
            "cohostInvite": None,
            "action": {"label": "Got it", "path": None},
            "secondAction": {"label": "Remind", "path": None},
        }
    ]
    assert await _updates(api, await on_the_phone(found["dave"]), found["thread"]) == [
        {
            "kind": "payment_sent",
            "title": "Payment",
            "detail": None,
            "bookingId": found["booking"]["id"],
            "registrationId": None,
            "paymentId": None,
            "inviteState": None,
            "inviteKind": None,
            "invite": None,
            "change": None,
            "join": None,
            "lessonRequest": None,
            "cohostInvite": None,
            "action": {"label": "View payment", "path": "/money"},
            "secondAction": None,
        }
    ]


async def test_sent_via_visible_only_to_the_author(api: httpx.AsyncClient) -> None:
    found = await _paid_world(api)
    dave = await on_the_phone(found["dave"])
    await api.post(f"/v1/threads/{found['thread']}/messages", headers=found["coach"], json={"body": "From the assistant"})
    await _db.db.query("UPDATE messages SET sent_via = 'mcp:testcli' WHERE body = 'From the assistant'")
    await api.post(f"/v1/threads/{found['thread']}/messages", headers=dave, json={"body": "Thanks!"})
    as_coach = (await api.get(f"/v1/threads/{found['thread']}/messages", headers=found["coach"])).json()["messages"]
    assert next(m for m in as_coach if m["body"] == "From the assistant")["sentVia"] == "mcp:testcli"
    assert next(m for m in as_coach if m["body"] == "Thanks!")["sentVia"] is None
    as_dave = (await api.get(f"/v1/threads/{found['thread']}/messages", headers=dave)).json()["messages"]
    assert next(m for m in as_dave if m["body"] == "From the assistant")["sentVia"] is None
    assert next(m for m in as_dave if m["body"] == "Thanks!")["sentVia"] is None
