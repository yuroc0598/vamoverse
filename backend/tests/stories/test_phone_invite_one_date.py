from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _weekly(teacher: dict, capacity: int, methods: list[str], price_cents: int = 0) -> tuple[dict[str, str], list[str]]:
    lesson = await world.lesson(
        teacher,
        kind="group",
        title="Cardio Tennis",
        capacity=capacity,
        priceCents=price_cents,
        methods=methods,
        startDate=world.in_days(2),
        startTime="18:00",
        durationMinutes=60,
        repeatWeekdays=[5],
        allowOverlap=True,
        holidays="keep",
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at, id", [lesson["offering"]["id"]])
    assert len(rows) >= 2
    return await on_the_phone(teacher), [r["id"] for r in rows]


async def test_phone_invite_holds_one_weekly_date(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach, sessions = await _weekly(teacher, 2, [])
    target = sessions[1]
    invite = await api.post(f"/v1/coach/sessions/{target}/phone-invites", headers=_new(coach), json={"phone": "+14155550142", "name": "Sam"})
    assert invite.status_code == 201, invite.text[:300]
    body = invite.json()
    assert body["seriesScoped"] is False
    [hold] = await db.db.query("SELECT invite_id AS id, delivered_at AS delivered FROM session_phone_invites WHERE session_id = $1", [target])
    assert (hold["id"], hold["delivered"]) == (body["inviteId"], None)
    managed = (await api.get(f"/v1/coach/sessions/{target}", headers=coach)).json()
    assert [i for i in managed["invitees"] if i["inviteId"] == body["inviteId"] and i["phone"] == "(415) 555-0142"]
    other = (await api.get(f"/v1/coach/sessions/{sessions[0]}", headers=coach)).json()
    assert all(i["inviteId"] != body["inviteId"] for i in other["invitees"])


async def test_phone_invite_refuses_a_full_date(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach, sessions = await _weekly(teacher, 1, ["cash"], 500)
    target = sessions[1]
    player = await world.player("Pat Player")
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [player["userId"]])
    filled = await api.post("/v1/bookings", headers=_new(await on_the_phone(player)), json={"sessionId": target, "playerIds": [mine["id"]], "method": "cash"})
    assert filled.status_code == 201, filled.text[:300]
    invite = await api.post(f"/v1/coach/sessions/{target}/phone-invites", headers=_new(coach), json={"phone": "+14155550143"})
    assert invite.status_code == 409, invite.text[:300]
    assert invite.json()["error"]["message"] == "This session is full. Raise its capacity first."
    rows = await db.db.query("SELECT 1 FROM session_phone_invites WHERE session_id = $1", [target])
    assert rows == []


async def test_phone_invite_arrives_when_the_number_joins(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach, sessions = await _weekly(teacher, 2, [])
    target = sessions[1]
    phone = "+14155550144"
    invite = await api.post(f"/v1/coach/sessions/{target}/phone-invites", headers=_new(coach), json={"phone": phone})
    assert invite.status_code == 201, invite.text[:300]
    player = await world.player("Jo Joiner")
    await db.db.query("UPDATE users SET phone = $1, phone_verified_at = now() WHERE id = $2", [phone, player["userId"]])
    [code] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=_new(await on_the_phone(player)), json={"code": code["code"]})
    assert joined.status_code == 201, joined.text[:300]
    assert joined.json()["invitedLessons"] == 1
    [booking] = await db.db.query(
        "SELECT status FROM bookings WHERE session_id = $1 AND player_id = (SELECT id FROM players WHERE user_id = $2)", [target, player["userId"]]
    )
    assert booking["status"] == "invited"
    [hold] = await db.db.query("SELECT delivered_at AS delivered FROM session_phone_invites WHERE session_id = $1", [target])
    assert hold["delivered"] is not None
