from datetime import date, timedelta
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _setup(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, str]:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    start = (date.today() + timedelta(days=5)).isoformat()
    end = (date.today() + timedelta(days=6)).isoformat()
    event = await world.camp(
        teacher,
        locationName="Central Park Courts",
        title="Winter Junior Camp",
        audience="all",
        schedule={"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        methods=["cash"],
        options=[{"label": "Whole camp", "priceCents": 20000}],
    )
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2014)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    dave = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event['event']['id']}/registrations",
        headers=keyed(dave),
        json={
            "entries": [{"playerId": noah["id"], "optionId": event["options"][0]["id"]}, {"playerId": leo["id"], "optionId": event["options"][0]["id"]}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert made.status_code == 201, made.text[:300]
    return await on_the_phone(teacher), dave, event["event"]["id"], event["options"][0]["id"]


async def _bodies(api: httpx.AsyncClient, side: dict[str, str]) -> list[str]:
    out = []
    threads = (await api.get("/v1/threads", headers=side)).json()["items"]
    for thread in threads:
        chat = await api.get(f"/v1/threads/{thread['id']}/messages", headers=side)
        assert chat.status_code == 200, chat.text[:300]
        out += [(m.get("body") or "") for m in chat.json()["messages"]]
    return out


async def _move_cards(api: httpx.AsyncClient, side: dict[str, str]) -> list[dict]:
    out = []
    threads = (await api.get("/v1/threads", headers=side)).json()["items"]
    for thread in threads:
        chat = await api.get(f"/v1/threads/{thread['id']}/messages", headers=side)
        for m in chat.json()["messages"]:
            update = m.get("update") or {}
            if update.get("kind") == "change_request":
                out.append({"thread": thread["id"], "body": m.get("body"), "key": (update.get("eventKey") or "")})
    return out


async def test_move_now_says_moved_everywhere(api: httpx.AsyncClient) -> None:
    coach, dave, event_id, _ = await _setup(api)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    target = (date.today() + timedelta(days=9)).isoformat()
    preview = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/move-preview", headers=keyed(coach), json={"wish": {"date": target}})
    assert preview.is_success, preview.text[:300]
    moved = await api.post(
        f"/v1/host/events/{event_id}/days/{day['id']}/move-now",
        headers={**keyed(coach), "Idempotency-Key": uuid4().hex},
        json={"wish": {"date": target}, "version": preview.json()["version"], "reasonKey": "court_availability"},
    )
    assert moved.status_code in (200, 201), moved.text[:300]
    for side in (coach, dave):
        assert not [b for b in await _bodies(api, side) if "asked to move" in b], side
    dave_cards = await _move_cards(api, dave)
    assert len(dave_cards) == 2, dave_cards
    assert all("moved" in c["body"] for c in dave_cards)
    assert sum("Noah" in c["body"] for c in dave_cards) == 1
    coach_cards = await _move_cards(api, coach)
    assert len(coach_cards) == 2, coach_cards
    assert all(c["body"].startswith("You moved") for c in coach_cards)


async def test_ask_first_still_asks(api: httpx.AsyncClient) -> None:
    coach, dave, event_id, _ = await _setup(api)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    target = (date.today() + timedelta(days=9)).isoformat()
    preview = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/move-preview", headers=keyed(coach), json={"wish": {"date": target}})
    assert preview.is_success, preview.text[:300]
    asked = await api.post(
        f"/v1/host/events/{event_id}/days/{day['id']}/move-requests",
        headers={**keyed(coach), "Idempotency-Key": uuid4().hex},
        json={"wish": {"date": target}, "version": preview.json()["version"], "reasonKey": "court_availability"},
    )
    assert asked.status_code in (200, 201), asked.text[:300]
    assert [b for b in await _bodies(api, dave) if "asked to move" in b]
