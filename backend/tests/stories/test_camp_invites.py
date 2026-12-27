import re
import uuid
from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [provider])
    return coach_headers, provider


async def _camper(api: httpx.AsyncClient, name: str) -> tuple[dict[str, str], str]:
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    [me] = (await api.get("/v1/players", headers=player_headers)).json()["items"]
    return player_headers, me["id"]


async def _camp(
    api: httpx.AsyncClient, coach_headers: dict[str, str], start: str, end: str, price_cents: int, *, methods: list[str] | None = None
) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": methods or ["card"],
            "options": [{"label": "Whole camp", "priceCents": price_cents}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _day_ids(event_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return [row["id"] for row in rows]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _connect(api: httpx.AsyncClient, coach_headers: dict[str, str], camper_headers: dict[str, str], camper_id: str) -> None:
    lesson = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 500,
            "methods": ["cash"],
            "startDate": _in(2),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert lesson.is_success, lesson.text[:300]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson.json()["offering"]["id"]])
    made = await api.post(
        "/v1/bookings",
        headers={**camper_headers, "Idempotency-Key": uuid.uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [camper_id], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:200]


async def test_280_invite_stays_open_repriced_then_closes(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(6), _in(8), 25500)
    [first_day, second_day, third_day] = await _day_ids(event_id)
    camper_headers, camper_id = await _camper(api, "Leo Kim")
    await _connect(api, coach_headers, camper_headers, camper_id)
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach_headers), json={"playerId": camper_id})
    assert invite.status_code == 201, invite.text[:300]
    reg_id = invite.json()["registrationId"]

    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{second_day}/cancel", headers=keyed(coach_headers), json={"reason": "Weather"})
    assert cancelled.is_success, cancelled.text[:300]
    [row] = await db.db.query("SELECT status, price_cents AS price FROM event_registrations WHERE id = $1", [reg_id])
    assert (row["status"], row["price"]) == ("invited", 17000)
    told = await db.db.query(
        "SELECT count(*)::int AS n FROM notifications WHERE user_id = (SELECT booked_by_user_id FROM event_registrations WHERE id = $1)",
        [reg_id],
    )
    assert told[0]["n"] >= 1

    for day_id in (first_day, third_day):
        cancelled = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=keyed(coach_headers), json={"reason": "Weather"})
        assert cancelled.is_success, cancelled.text[:300]
    [row] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert row["status"] == "expired"
    detail = await api.get(f"/v1/registrations/{reg_id}", headers=camper_headers)
    assert detail.is_success, detail.text[:200]
    assert detail.json()["notice"] == "Winter Junior Camp was cancelled. No days remain."

    other_headers, other_id = await _camper(api, "Noah Kim")
    refused = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(other_headers),
        json={"optionId": option_id, "playerId": other_id, "photoConsent": True, "method": "card"},
    )
    assert refused.status_code == 403, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "cancelled"

    found = await api.get("/v1/events", headers=camper_headers, params={"query": "Winter Junior Camp"})
    assert found.is_success, found.text[:200]
    assert event_id not in [card["id"] for card in found.json()["items"]]


async def test_280_invite_accept_snapshots_current_terms(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(6), _in(7), 15000)
    [first_day, _] = await _day_ids(event_id)
    camper_headers, camper_id = await _camper(api, "Leo Kim")
    await _connect(api, coach_headers, camper_headers, camper_id)
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach_headers), json={"playerId": camper_id})
    assert invite.status_code == 201, invite.text[:300]

    edited = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"refund": {"fullRefundDaysBefore": 1, "lateRefundPct": 0}})
    assert edited.is_success, edited.text[:300]
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(camper_headers),
        json={"optionId": option_id, "playerId": camper_id, "photoConsent": True, "method": "card"},
    )
    assert placed.status_code == 201, placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    [row] = await db.db.query(
        "SELECT refund_full_days_before AS full, refund_late_pct AS pct, refund_first_day_id AS day FROM event_registrations WHERE id = $1", [reg_id]
    )
    assert (row["full"], row["pct"], row["day"]) == (1, 0, first_day)


async def test_decline_invite_releases_every_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(6), _in(7), 15000)
    camper_headers, camper_id = await _camper(api, "Leo Kim")
    await _connect(api, coach_headers, camper_headers, camper_id)
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach_headers), json={"playerId": camper_id})
    assert invite.status_code == 201, invite.text[:300]
    reg_id = invite.json()["registrationId"]

    preview = await api.get(f"/v1/registrations/{reg_id}/decline-preview", headers=camper_headers)
    assert preview.is_success, preview.text[:200]
    assert len(preview.json()["days"]) == 2
    assert preview.json()["spotsLine"] == "Both spots will be released."

    declined = await api.post(f"/v1/registrations/{reg_id}/decline", headers=keyed(camper_headers))
    assert declined.is_success, declined.text[:300]
    [row] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert row["status"] == "declined"
    again = await api.post(f"/v1/registrations/{reg_id}/decline", headers=keyed(camper_headers))
    assert (again.status_code, again.json()["error"]["details"]["reason"]) == (409, "not_invited")


async def test_104_report_pins_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(6), _in(7), 15000, methods=["venmo"])
    camper_headers, camper_id = await _camper(api, "Leo Kim")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(camper_headers),
        json={"optionId": option_id, "playerId": camper_id, "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code == 201, placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(camper_headers), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    before = (await api.get(f"/v1/registrations/{reg_id}", headers=camper_headers)).json()
    assert before["purpose"] is not None
    assert [s["day"] for s in before["purpose"]["sessions"]] == [_in(6), _in(7)]

    await db.db.query(
        "UPDATE event_days SET date = date + 2, starts_at = starts_at + interval '2 days', ends_at = ends_at + interval '2 days' WHERE event_id = $1",
        [event_id],
    )
    after = (await api.get(f"/v1/registrations/{reg_id}", headers=camper_headers)).json()
    assert [s["day"] for s in after["purpose"]["sessions"]] == [_in(6), _in(7)]
    assert [d["date"] for d in after["days"]] == [_in(8), _in(9)]


async def test_280_last_day_cancel_closes_invite_as_event_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _provider = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(9), _in(11), 15000)
    camper_headers, camper_id = await _camper(api, "Leo Kim")
    await _connect(api, coach_headers, camper_headers, camper_id)
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach_headers), json={"playerId": camper_id})
    assert invite.status_code == 201, invite.text[:300]
    reg_id = invite.json()["registrationId"]
    for day_id in await _day_ids(event_id):
        dropped = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=keyed(coach_headers), json={"reason": "rain"})
        assert dropped.is_success, dropped.text[:300]
    [row] = await db.db.query("SELECT status, invite_end_reason AS reason FROM event_registrations WHERE id = $1", [reg_id])
    assert (row["status"], row["reason"]) == ("expired", "event_cancelled")
    done = await db.db.query("SELECT outcome FROM todo_done WHERE item_id = $1 ORDER BY outcome", [f"event_invite:{reg_id}"])
    assert [d["outcome"] for d in done] == ["Winter Junior Camp was cancelled. No days remain."] * 2
    stale = await db.db.query("SELECT count(*)::int AS n FROM messages WHERE body LIKE '%No answer in time%'")
    assert stale[0]["n"] == 0
    assert set(await _both_chats(api, coach_headers, camper_headers)) == {"event_cancelled"}


async def test_280_whole_camp_cancel_closes_invite_as_event_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _provider = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(9), _in(11), 15000)
    camper_headers, camper_id = await _camper(api, "Leo Kim")
    await _connect(api, coach_headers, camper_headers, camper_id)
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach_headers), json={"playerId": camper_id})
    assert invite.status_code == 201, invite.text[:300]
    reg_id = invite.json()["registrationId"]
    done = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(coach_headers), json={"reason": "rain"})
    assert done.is_success, done.text[:300]
    [row] = await db.db.query("SELECT status, invite_end_reason AS reason FROM event_registrations WHERE id = $1", [reg_id])
    assert (row["status"], row["reason"]) == ("expired", "event_cancelled")
    lines = await db.db.query("SELECT outcome FROM todo_done WHERE item_id = $1 ORDER BY outcome", [f"event_invite:{reg_id}"])
    assert [d["outcome"] for d in lines] == ["Winter Junior Camp was cancelled. No days remain."] * 2
    assert set(await _both_chats(api, coach_headers, camper_headers)) == {"event_cancelled"}


async def _both_chats(api: httpx.AsyncClient, *sides: dict[str, str]) -> list[str]:
    seen = []
    for side in sides:
        threads = (await api.get("/v1/threads", headers=side)).json()["items"]
        for thread in threads:
            chat = await api.get(f"/v1/threads/{thread['id']}/messages", headers=side)
            assert chat.status_code == 200, chat.text[:300]
            seen += [m["update"]["invite"]["state"] for m in chat.json()["messages"] if (m.get("update") or {}).get("invite")]
    return seen


async def test_an_open_invite_is_never_shown_as_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(6), _in(7), 15000)
    camper, player_id = await _camper(api, "Leo Kim")
    await _connect(api, coach, camper, player_id)
    invited = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach), json={"playerId": player_id})
    assert invited.status_code == 201, invited.text[:300]
    reg_id = invited.json()["registrationId"]
    shown = (await api.get(f"/v1/registrations/{reg_id}", headers=camper)).json()
    assert shown["registration"]["status"] == "invited"
    assert (shown["headline"]["title"], shown["headline"]["tone"]) == ("Alex invited Leo", "warning")
    assert re.fullmatch(r"Answer by \w{3}, \w{3} \d+(, \d{4})? at \d+(:\d\d)? [AP]M\.", shown["headline"]["body"]), shown["headline"]
    await api.post(f"/v1/registrations/{reg_id}/decline", headers=keyed(camper))
    over = (await api.get(f"/v1/registrations/{reg_id}", headers=camper)).json()
    assert (over["headline"]["title"], over["headline"]["tone"]) == ("Invite declined", "muted")
