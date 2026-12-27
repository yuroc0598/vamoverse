from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo', safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
    return await on_the_phone(coach_actor)


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Dave Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


async def _camp(api: httpx.AsyncClient, coach: dict[str, str]) -> tuple[str, str, str]:
    day_a = date.today() + timedelta(days=5)
    day_b = date.today() + timedelta(days=8)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {
                "startDate": day_a.isoformat(),
                "endDate": day_b.isoformat(),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [day_a.isoweekday() % 7, day_b.isoweekday() % 7],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event_id])
    return event_id, created.json()["options"][0]["id"], first["id"]


def _label(day: date) -> str:
    return day.strftime("%b ") + str(day.day)


async def _signup(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, kids: list[str]) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": k, "optionId": option_id} for k in kids], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["order"]["id"]


async def _report_one(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, kid: str) -> None:
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"playerId": kid, "optionId": option_id, "photoConsent": True, "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    sent = await api.post(f"/v1/registrations/{made.json()['registration']['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]


async def _report(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, kids: list[str]) -> None:
    order_id = await _signup(api, parent, event_id, option_id, kids)
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]


async def _move_first_day(api: httpx.AsyncClient, coach: dict[str, str], parent: dict[str, str], event_id: str, day_id: str, kids: list[str]) -> None:
    target = date.today() + timedelta(days=9)
    wish = {"date": target.isoformat(), "startTime": "09:00", "endTime": "12:00"}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=parent)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(parent),
        json={"version": seen["version"], "answers": [{"playerId": k, "choice": "yes"} for k in kids]},
    )
    assert done.status_code == 200, done.text[:400]
    assert done.json()["card"]["state"] == "applied"


async def _claim_texts(api: httpx.AsyncClient, coach: dict[str, str]) -> list[str]:
    todo = await api.get("/v1/todo", headers=coach)
    assert todo.is_success, todo.text[:200]
    return [c["text"] for c in todo.json()["cards"] if c["kind"] == "claim"]


async def test_reported_then_moved_keeps_paid_for_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id, day_id = await _camp(api, coach)
    parent, noah_id, leo_id = await _family(api)
    await _report(api, parent, event_id, option_id, [noah_id, leo_id])
    before = await _claim_texts(api, coach)
    assert len(before) == 1
    await _move_first_day(api, coach, parent, event_id, day_id, [noah_id, leo_id])
    after = await _claim_texts(api, coach)
    assert after == before
    old_a = _label(date.today() + timedelta(days=5))
    assert old_a in after[0], after[0]


async def test_moved_then_reported_shows_new_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id, day_id = await _camp(api, coach)
    parent, noah_id, leo_id = await _family(api)
    order_id = await _signup(api, parent, event_id, option_id, [noah_id, leo_id])
    await _move_first_day(api, coach, parent, event_id, day_id, [noah_id, leo_id])
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    [text] = await _claim_texts(api, coach)
    assert _label(date.today() + timedelta(days=9)) in text, text
    assert _label(date.today() + timedelta(days=5)) not in text, text


async def test_one_reported_each_keeps_its_own_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id, day_id = await _camp(api, coach)
    parent, noah_id, leo_id = await _family(api)
    await _report_one(api, parent, event_id, option_id, noah_id)
    await _move_first_day(api, coach, parent, event_id, day_id, [noah_id])
    await _report_one(api, parent, event_id, option_id, leo_id)
    texts = await _claim_texts(api, coach)
    assert len(texts) == 2, texts
    old_a = _label(date.today() + timedelta(days=5))
    new_a = _label(date.today() + timedelta(days=9))
    noah_text = next(t for t in texts if "Noah" in t)
    leo_text = next(t for t in texts if "Leo" in t)
    assert old_a in noah_text and new_a not in noah_text, texts
    assert new_a in leo_text and old_a not in leo_text, texts


async def _claim_cards(api: httpx.AsyncClient, coach: dict[str, str]) -> list[dict]:
    thread = await api.get("/v1/todo/thread", headers=coach)
    assert thread.is_success, thread.text[:200]
    return [i for i in thread.json()["open"] if i["kind"] == "claim"]


def _iso(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def test_reported_tile_keeps_reported_days_after_move(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id, day_id = await _camp(api, coach)
    parent, noah_id, leo_id = await _family(api)
    await _report(api, parent, event_id, option_id, [noah_id, leo_id])
    await _move_first_day(api, coach, parent, event_id, day_id, [noah_id, leo_id])
    [text] = await _claim_texts(api, coach)
    [card] = await _claim_cards(api, coach)
    assert _label(date.today() + timedelta(days=5)) in text, text
    assert [d["date"] for d in card["days"]] == [_iso(5), _iso(8)], card["days"]


async def test_reported_tile_keeps_cancelled_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id, day_id = await _camp(api, coach)
    parent, noah_id, leo_id = await _family(api)
    await _report(api, parent, event_id, option_id, [noah_id, leo_id])
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    [text] = await _claim_texts(api, coach)
    [card] = await _claim_cards(api, coach)
    assert _label(date.today() + timedelta(days=5)) in text, text
    assert [d["date"] for d in card["days"]] == [_iso(5), _iso(8)], card["days"]


async def test_unreported_tile_shows_new_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id, day_id = await _camp(api, coach)
    parent, noah_id, leo_id = await _family(api)
    order_id = await _signup(api, parent, event_id, option_id, [noah_id, leo_id])
    await _move_first_day(api, coach, parent, event_id, day_id, [noah_id, leo_id])
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    [card] = await _claim_cards(api, coach)
    assert [d["date"] for d in card["days"]] == [_iso(8), _iso(9)], card["days"]


async def test_lesson_claim_tile_shows_its_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah_id, _ = await _family(api)
    made = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach),
        json={
            "kind": "group",
            "title": "Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 500,
            "methods": ["venmo"],
            "startDate": _iso(2),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert made.is_success, made.text[:300]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [made.json()["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=keyed(parent), json={"sessionId": session["id"], "playerIds": [noah_id], "method": "venmo"})
    assert booked.status_code == 201, booked.text[:300]
    sent = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    [card] = await _claim_cards(api, coach)
    assert [d["date"] for d in card["days"]] == [_iso(2)], card["days"]
