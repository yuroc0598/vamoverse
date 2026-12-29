import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _world(api: httpx.AsyncClient) -> dict:
    teacher, headers = await help.coach()
    await help.pay_methods(api, headers)
    return {"teacher": teacher, "headers": headers}


async def test_offered_booking_carries_confirm_by_deadline(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    full = await help.series(
        w["teacher"], title="Saturday Match Play", capacity=1, priceCents=3000, methods=["cash"], audience="all", startDate=world.in_days(3)
    )
    olive, _ = await help.player("Olive Chen")
    sam, _ = await help.player("Sam Okafor")
    await help.book(api, olive, full, method="cash")
    await help.book(api, sam, full, method="cash")
    await _db.db.query("UPDATE bookings SET status = 'offered', offer_expires_at = now() + interval '2 hours' WHERE booked_by_user_id = $1", [sam["userId"]])
    seen = await api.get("/v1/todo", headers=await on_the_phone(sam))
    assert seen.status_code == 200, seen.text[:200]
    card = next(c for c in seen.json()["cards"] if c["kind"] == "offer")
    assert re.fullmatch(r"A spot opened in Saturday Match Play on .+\. Confirm by .+\.", card["text"])
    thread = await api.get("/v1/todo/thread", headers=await on_the_phone(sam))
    assert thread.status_code == 200, thread.text[:200]
    row = next(r for r in thread.json()["open"] if r["id"] == card["id"])
    assert re.fullmatch(r"A spot opened in Saturday Match Play", row["title"])
    assert re.fullmatch(r".+ · confirm by .+", row["context"])


async def test_camp_waitlist_offer_and_invite_cards(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    start = world.in_days(10)
    created = await api.post(
        "/v1/host/events",
        headers=w["headers"],
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Camp",
            "audience": "adults",
            "capacity": 1,
            "schedule": {"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [{"label": "All days", "priceCents": 30000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=w["headers"], json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option = (await api.get(f"/v1/host/events/{event_id}", headers=w["headers"])).json()["options"][0]["id"]
    bo, _ = await help.player("Bo Lee")
    [bo_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [bo["userId"]])
    await help.make_client(api, w["teacher"], bo)
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(bo),
        json={
            "optionId": option,
            "playerId": bo_player["id"],
            "entries": [{"playerId": bo_player["id"], "optionId": option}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert first.status_code == 201, first.text[:300]
    ann, _ = await help.player("Ann Ray")
    [ann_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [ann["userId"]])
    [seed] = await _db.db.query("SELECT session_id AS id FROM bookings WHERE booked_by_user_id = $1 ORDER BY created_at DESC LIMIT 1", [bo["userId"]])
    await help.book(api, ann, seed["id"], method="cash")
    waiting = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(ann),
        json={
            "optionId": option,
            "playerId": ann_player["id"],
            "entries": [{"playerId": ann_player["id"], "optionId": option}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert waiting.status_code == 201, waiting.text[:300]
    assert waiting.json()["registrations"][0]["status"] == "waitlisted"
    await _db.db.query(
        "UPDATE event_registrations SET status = 'offered', offer_expires_at = now() + interval '2 hours' WHERE id = $1",
        [waiting.json()["registrations"][0]["id"]],
    )
    seen = await api.get("/v1/todo", headers=await on_the_phone(ann))
    assert seen.status_code == 200, seen.text[:200]
    offer = next(c for c in seen.json()["cards"] if c["kind"] == "offer")
    assert re.fullmatch(r"A spot opened in Camp on .+\. Confirm by .+\.", offer["text"])
    [action] = offer["actions"]
    assert (action["key"], action["label"], action["path"]) == ("confirm", "Confirm", offer["path"])


async def test_event_invite_card_invites_family(api: httpx.AsyncClient) -> None:
    teacher, headers = await help.coach()
    start = world.in_days(10)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Camp",
            "audience": "juniors",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [{"label": "All days", "priceCents": 30000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"][0]["id"]
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    invited = await api.post(f"/v1/host/events/{event_id}/options/{option}/invites", headers=headers, json={"playerId": leo["id"]})
    assert invited.status_code in (200, 201), invited.text[:200]
    seen = await api.get("/v1/todo", headers=await on_the_phone(dave))
    assert seen.status_code == 200, seen.text[:200]
    card = next(c for c in seen.json()["cards"] if c["kind"] == "event_invite")
    assert card["text"] == "Alex Rivera invited you to Camp for Leo."
    assert card["path"] == f"/e/{event_id}?option={option}"


async def test_series_invites_fold_into_one_card(api: httpx.AsyncClient) -> None:
    teacher, headers = await help.coach()
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    start = world.in_days(3)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "audience": "juniors",
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [1],
            "holidays": "keep",
            "endDate": world.in_days(30),
            "allowOverlap": True,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    sessions = await _db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [created.json()["offering"]["id"]]
    )
    assert len(sessions) >= 2
    for session in sessions[:2]:
        invited = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=headers, json={"playerId": leo["id"]})
        assert invited.status_code == 201, invited.text[:300]
    seen = await api.get("/v1/todo", headers=await on_the_phone(dave))
    assert seen.status_code == 200, seen.text[:200]
    series = [c for c in seen.json()["cards"] if c["kind"] == "invite_series"]
    assert len(series) == 1
    assert re.fullmatch(r"Alex invited Leo to weekly private lessons · Mondays from [A-Z][a-z]{2} [0-9]{1,2}", series[0]["text"])
