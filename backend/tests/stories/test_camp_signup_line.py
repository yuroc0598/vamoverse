import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [provider])
    return coach_headers, provider


async def _family_two(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str, str]:
    parent = await world.player("Dave Kim")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), parent["userId"], first["id"], second["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], start: str, end: str, price_cents: int, methods: list[str]) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": methods,
            "options": [{"label": "Whole camp", "priceCents": price_cents}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))).is_success
    return event_id, created.json()["options"][0]["id"]


async def _signed_lines() -> list[dict]:
    return await db.db.query(
        "SELECT audience, body, conversation_id FROM messages WHERE kind = 'update' AND update_kind = 'camp_signed_up' ORDER BY audience, body"
    )


async def test_281_signup_order_writes_one_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 15000, ["venmo"])
    parent, _, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    lines = await _signed_lines()
    assert [line["audience"] for line in lines] == ["coach", "others"], lines
    assert len({line["conversation_id"] for line in lines}) == 1
    for line in lines:
        assert line["body"].startswith("Noah and Leo signed up for Winter Junior Camp · "), line["body"]
        assert line["body"].endswith(".")


async def test_281_signup_card_after_payment_once(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 15000, ["card"])
    parent, _, noah_id, _ = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    assert await _signed_lines() == []
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    before = await _signed_lines()
    assert [line["audience"] for line in before] == ["coach", "others"], before
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert await _signed_lines() == before


async def test_281_signup_venmo_before_payment_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 15000, ["venmo"])
    parent, _, noah_id, _ = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    assert await _signed_lines() != []
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    rows = await db.db.query(
        "SELECT update_kind, created_at FROM messages WHERE kind = 'update' AND update_kind IN ('camp_signed_up', 'payment_sent') ORDER BY created_at, id"
    )
    kinds = [r["update_kind"] for r in rows]
    assert "payment_sent" in kinds
    assert kinds.index("camp_signed_up") < kinds.index("payment_sent"), kinds


async def test_281_signup_blocked_pair_stays_silent(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, provider = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 15000, ["venmo"])
    parent, user_id, noah_id, _ = await _family_two(api)
    [coach_user] = await db.db.query('SELECT user_id AS "userId" FROM providers WHERE id = $1', [provider])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [user_id, coach_user["userId"]])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "venmo"},
    )
    assert (made.status_code, made.json()["error"]["details"]["reason"]) == (403, "blocked_pair")
    assert await _signed_lines() == []


async def test_281_signup_repeat_webhook_while_blocked(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, provider = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 15000, ["card"])
    parent, user_id, noah_id, _ = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    before = await _signed_lines()
    assert len(before) == 2
    [coach_user] = await db.db.query('SELECT user_id AS "userId" FROM providers WHERE id = $1', [provider])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [user_id, coach_user["userId"]])
    again = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert again.is_success, again.text[:300]
    assert await _signed_lines() == before
    [row] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [made.json()["registration"]["id"]])
    assert row["status"] == "confirmed"


async def test_281_signup_long_camp_stays_short(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(20), 15000, ["venmo"])
    parent, _, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    lines = await _signed_lines()
    assert len(lines) == 2
    assert all(len(line["body"]) < 600 for line in lines)


def test_281_signup_many_names_cap() -> None:
    from app.domains.chat.service.camp_signup import short_names

    assert short_names(["Noah", "Leo"]) == "Noah and Leo"
    long_names = ["Bartholomew", "Alexandria", "Christopher", "Evangeline"] * 5
    capped = short_names(long_names)
    assert len(capped) <= 150
    assert capped == "Bartholomew and 19 others"


async def _connect(api: httpx.AsyncClient, coach_headers: dict[str, str], parent: dict[str, str], player_id: str) -> None:
    import uuid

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
        "/v1/bookings", headers={**parent, "Idempotency-Key": uuid.uuid4().hex}, json={"sessionId": session["id"], "playerIds": [player_id], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:200]


async def test_281_signup_invite_accept_writes_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 15000, ["venmo"])
    parent, _, noah_id, _ = await _family_two(api)
    await _connect(api, coach, parent, noah_id)
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach), json={"playerId": noah_id})
    assert invite.status_code == 201, invite.text[:300]
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code == 201, placed.text[:300]
    lines = await _signed_lines()
    assert [line["audience"] for line in lines] == ["coach", "others"], lines
    assert all("Noah signed up for Winter Junior Camp" in line["body"] for line in lines)


async def test_281_signup_invite_with_sibling_one_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 15000, ["venmo"])
    parent, _, noah_id, leo_id = await _family_two(api)
    await _connect(api, coach, parent, noah_id)
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach), json={"playerId": noah_id})
    assert invite.status_code == 201, invite.text[:300]
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    lines = await _signed_lines()
    assert [line["audience"] for line in lines] == ["coach", "others"], lines
    assert all("Noah and Leo signed up for Winter Junior Camp" in line["body"] for line in lines)


async def test_281_signup_line_starts_thread_unread(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 15000, ["venmo"])
    parent, _, noah_id, leo_id = await _family_two(api)
    before = await api.get("/v1/threads", headers=parent)
    assert before.json()["items"] == []
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    mine = await api.get("/v1/threads", headers=parent)
    theirs = await api.get("/v1/threads", headers=coach)
    assert [(t["unread"], t["kind"]) for t in mine.json()["items"] if t["kind"] == "direct"] == [(1, "direct")]
    assert [(t["unread"], t["kind"]) for t in theirs.json()["items"] if t["kind"] == "direct"] == [(1, "direct")]
    assert mine.json()["items"][0]["kind"] == "direct"
