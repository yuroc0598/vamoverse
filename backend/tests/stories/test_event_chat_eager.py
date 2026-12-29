import asyncio
import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import authed, fresh_phone, keyed, onboard_coach, onboard_player, signup
from tests.stories.people import card_coach


async def _coach(api: httpx.AsyncClient, database: db.Db, name: str = "Alex Rivera") -> dict[str, str]:
    headers = await card_coach(api, name)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = $1)", [name])
    await database.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis', offers_hitting = TRUE WHERE id = $1", [coach["id"]])
    return headers


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], **over) -> str:
    start = date.fromisoformat(world.today()) + timedelta(days=14)
    body = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Chat Camp",
        "audience": "adults",
        "capacity": 10,
        "schedule": {"startDate": start.isoformat(), "endDate": (start + timedelta(days=2)).isoformat(), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": [{"label": "Whole week", "priceCents": 0}],
    }
    body.update(over)
    made = await api.post("/v1/host/events", headers=keyed(coach_headers), json=body)
    assert made.status_code in (200, 201), made.text[:300]
    return made.json()["event"]["id"]


async def _threads(api: httpx.AsyncClient, headers: dict[str, str]) -> list[dict]:
    return (await api.get("/v1/threads", headers=headers)).json()["items"]


async def test_publish_opens_exactly_one_creator_chat(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    event_id = await _camp(api, coach_headers)
    assert [t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id] == []
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    [chat] = [t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id]
    members = (await api.get(f"/v1/threads/{chat['id']}/members", headers=coach_headers)).json()
    assert len(members["members"]) == 1 and members["members"][0]["me"] is True
    renamed = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"title": "Chat Camp 2"})
    assert renamed.is_success, renamed.text[:200]
    assert len([t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id]) == 1


async def test_double_publish_leaves_one_chat(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    event_id = await _camp(api, coach_headers)
    first = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert first.is_success, first.text[:200]

    async def publish() -> httpx.Response:
        return await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})

    await asyncio.gather(publish(), publish())
    assert len([t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id]) == 1


async def test_juniors_camp_chat_is_announcement(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    event_id = await _camp(api, coach_headers, audience="juniors")
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    [chat] = [t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id]
    assert chat["mode"] == "announcement"


async def test_cohost_accepted_before_publish_joins(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    sam_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Sam Fox"), "Sam Fox")
    [sam] = await database.query("SELECT id FROM users WHERE display_name = 'Sam Fox'")
    event_id = await _camp(api, coach_headers)
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach_headers), json={"userId": sam["id"]})
    assert invited.is_success, invited.text[:200]
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(sam_headers), json={"accept": True})
    assert accepted.is_success, accepted.text[:200]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    [chat] = [t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id]
    members = (await api.get(f"/v1/threads/{chat['id']}/members", headers=coach_headers)).json()
    assert len(members["members"]) == 2


async def test_late_cohost_joins_without_changing_creator(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    sam_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Sam Fox"), "Sam Fox")
    [sam] = await database.query("SELECT id FROM users WHERE display_name = 'Sam Fox'")
    event_id = await _camp(api, coach_headers)
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach_headers), json={"userId": sam["id"]})
    assert invited.is_success, invited.text[:200]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    [first] = [t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id]
    assert first["title"] == "Chat Camp"
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(sam_headers), json={"accept": True})
    assert accepted.is_success, accepted.text[:200]
    started = await api.post("/v1/threads", headers=keyed(sam_headers), json={"eventId": event_id})
    assert started.json()["threadId"] == first["id"]
    members = (await api.get(f"/v1/threads/{first['id']}/members", headers=coach_headers)).json()
    assert len(members["members"]) == 2


async def test_refused_publish_leaves_a_draft_without_chats(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    event_id = await _camp(api, coach_headers)
    renamed = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"title": "Renamed Camp"})
    assert renamed.is_success, renamed.text[:200]
    stranger_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Taylor Quinn"), "Taylor Quinn")
    refused = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(stranger_headers), json={})
    assert refused.status_code in (403, 404), refused.text[:200]
    assert [t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id] == []
    [row] = await database.query("SELECT status FROM events WHERE id = $1", [event_id])
    assert row["status"] == "draft"


async def test_missing_chat_is_recreated_lazily(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    event_id = await _camp(api, coach_headers)
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    await database.query("DELETE FROM conversations WHERE event_id = $1", [event_id])
    assert [t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id] == []
    started = await api.post("/v1/threads", headers=keyed(coach_headers), json={"eventId": event_id})
    assert started.status_code == 201, started.text[:200]
    again = [t for t in await _threads(api, coach_headers) if t.get("eventId") == event_id]
    assert [t["id"] for t in again] == [started.json()["threadId"]]


async def _lesson(api: httpx.AsyncClient, coach_headers: dict[str, str], **over) -> dict:

    start = date.fromisoformat(world.today()) + timedelta(days=3)
    body = {
        "kind": "group",
        "title": "Clinic",
        "capacity": 4,
        "priceCents": 0,
        "startDate": start.isoformat(),
        "startTime": "18:00",
        "durationMinutes": 60,
        "allowOverlap": True,
        "holidays": "keep",
    }
    body.update(over)
    made = await api.post("/v1/coach/offerings", headers=keyed(coach_headers), json=body)
    assert made.status_code in (200, 201), made.text[:300]
    return made.json()["offering"]


async def _offering_threads(database: db.Db, offering_id: str) -> list[dict]:
    return await database.query("SELECT id, mode, title FROM conversations WHERE offering_id = $1", [offering_id])


async def test_lesson_chats_follow_the_kind(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    group = await _lesson(api, coach_headers)
    semi = await _lesson(api, coach_headers, kind="semi_private", title="Pair lesson", capacity=2, startTime="09:00")
    priv = await _lesson(api, coach_headers, kind="private", title="Private", capacity=1, startTime="11:00", priceCents=5000, methods=["cash"])
    hit = await _lesson(api, coach_headers, kind="hitting", title="Hitting", capacity=1, startTime="13:00", priceCents=4000, methods=["cash"])
    for offering in (group, semi):
        [thread] = await _offering_threads(database, offering["id"])
        assert thread["mode"] == "chat"
    assert await _offering_threads(database, priv["id"]) == []
    assert await _offering_threads(database, hit["id"]) == []


async def test_juniors_lesson_chat_is_announcement(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    made = await _lesson(api, coach_headers, audience="juniors", title="Junior clinic", capacity=6)
    [thread] = await _offering_threads(database, made["id"])
    assert (thread["mode"], thread["title"]) == ("announcement", "Junior clinic")


async def test_refused_lesson_create_leaves_no_chat(api: httpx.AsyncClient, database: db.Db) -> None:

    coach_headers = await _coach(api, database)
    [before] = await database.query("SELECT count(*)::int AS n FROM conversations")
    past = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Past",
            "capacity": 4,
            "priceCents": 0,
            "startDate": (date.fromisoformat(world.today()) - timedelta(days=2)).isoformat(),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert past.status_code >= 400, past.text[:200]
    assert past.json()["error"]["details"]["reason"] == "start_passed"
    [after] = await database.query("SELECT count(*)::int AS n FROM conversations")
    assert after["n"] == before["n"]


async def test_hitter_only_gets_no_camp_or_group_chat(api: httpx.AsyncClient, database: db.Db) -> None:

    day = world.in_days(3)

    token = await signup(api, fresh_phone(), "Sam Okafor")
    headers = authed(token)
    done = await api.post(
        "/v1/me/onboarding",
        headers=headers,
        json={"displayName": "Sam Okafor", "adult": True, "offersCoaching": False, "offersHitting": True, "playsTennis": False},
    )
    assert done.status_code in (200, 201), done.text[:200]
    camp = await api.post(
        "/v1/host/events",
        headers=keyed(headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Hitter Camp",
            "capacity": 10,
            "schedule": {"startDate": day, "endDate": day, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Whole week", "priceCents": 0}],
        },
    )
    assert camp.status_code == 403, camp.text[:200]
    group = await api.post(
        "/v1/coach/offerings",
        headers=keyed(headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "capacity": 4,
            "priceCents": 0,
            "startDate": day,
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert group.status_code == 403, group.text[:200]
    hit = await api.post(
        "/v1/coach/offerings",
        headers=keyed(headers),
        json={
            "kind": "hitting",
            "title": "Hitting",
            "capacity": 1,
            "priceCents": 4000,
            "methods": ["cash"],
            "startDate": day,
            "startTime": "13:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert hit.status_code in (200, 201), hit.text[:300]
    assert await _offering_threads(database, hit.json()["offering"]["id"]) == []
    mine = (await api.get("/v1/threads", headers=headers)).json()["items"]
    assert mine == []


async def test_invite_only_lessons_keep_a_coach_only_chat(api: httpx.AsyncClient, database: db.Db) -> None:

    coach_headers = await _coach(api, database)
    maya_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    players = (await api.get("/v1/players", headers=maya_headers)).json()["items"]
    maya_id = next(p["id"] for p in players if p["guardianUserId"] is None)
    [me] = await database.query("SELECT id FROM users WHERE display_name = 'Maya Chen'")
    linked = await api.post("/v1/me/coaches", headers=keyed(maya_headers), json={"code": await _invite_code(api, coach_headers), "playerId": maya_id})
    assert linked.is_success, linked.text[:200]

    semi = await _lesson(
        api, coach_headers, kind="semi_private", title="Pair lesson", capacity=2, priceCents=6000, methods=["cash"], startTime="09:00", forPlayerId=maya_id
    )
    assert semi.get("visibility") == "invite"
    [thread] = await _offering_threads(database, semi["id"])
    assert thread["mode"] == "chat"
    mine = (await api.get("/v1/threads", headers=maya_headers)).json()["items"]
    assert [t["id"] for t in mine if t["id"] == thread["id"]] == []
    [booking] = await database.query("SELECT id FROM bookings WHERE offering_id = $1", [semi["id"]])
    accepted = await api.post(f"/v1/bookings/{booking['id']}/accept-invite", headers=keyed(maya_headers), json={"method": "cash"})
    assert accepted.is_success, accepted.text[:200]
    mine = (await api.get("/v1/threads", headers=maya_headers)).json()["items"]
    assert [t["id"] for t in mine if t["id"] == thread["id"]] == [thread["id"]]

    priv = await _lesson(
        api, coach_headers, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["cash"], startTime="11:00", forPlayerId=maya_id
    )
    assert await _offering_threads(database, priv["id"]) == []
    _ = me


async def _invite_code(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> str:

    page = (await api.get("/v1/coach/invite-page", headers=coach_headers)).json()["inviteUrl"]
    return re.search(r"invite=([0-9a-f]+)", page).group(1)
