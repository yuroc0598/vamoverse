import datetime

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict[str, str]]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    await api.patch("/v1/coach/pay-methods", headers=headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    return teacher, headers


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> dict:
    start = (datetime.date.today() + datetime.timedelta(days=2)).isoformat()
    end = (datetime.date.today() + datetime.timedelta(days=4)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 6,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 30, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    return (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()


async def _family(api: httpx.AsyncClient, event_id: str, option_id: str, name: str, kids: list[str]) -> tuple[dict, dict[str, str], list[str]]:
    parent = await world.player(name)
    ids = [(await world.junior(parent, kid, 2015))["id"] for kid in kids]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [ids])
    phone = await on_the_phone(parent)
    for kid_id in ids:
        made = await api.post(
            f"/v1/events/{event_id}/registrations", headers=keyed(phone), json={"optionId": option_id, "playerId": kid_id, "photoConsent": True}
        )
        assert made.status_code in (200, 201), made.text[:300]
    return parent, phone, ids


async def _setup(api: httpx.AsyncClient) -> dict:
    teacher, coach = await _coach(api)
    detail = await _camp(api, coach)
    event_id = detail["event"]["id"]
    option_id = detail["options"][0]["id"]
    parent, mine, kids = await _family(api, event_id, option_id, "Dave Kim", ["Noah Kim", "Leo Kim"])
    return {"coach": coach, "teacher": teacher, "event": event_id, "days": detail["days"], "mine": mine, "kids": kids, "parent": parent}


def _wish(day_shift: int = 9, start: str = "15:00") -> dict:
    return {"date": (datetime.date.today() + datetime.timedelta(days=day_shift)).isoformat(), "startTime": start, "endTime": "18:00"}


async def _ask(api: httpx.AsyncClient, coach: dict[str, str], event_id: str, day_id: str, wish: dict) -> dict:
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    return asked.json()["card"]


async def _move_now(api: httpx.AsyncClient, coach: dict[str, str], event_id: str, day_id: str, wish: dict) -> dict:
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    moved = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-now",
        headers=keyed(coach),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert moved.status_code in (200, 201), moved.text[:400]
    return moved.json()["card"]


async def _todos(api: httpx.AsyncClient, mine: dict[str, str]) -> list[dict]:
    listed = await api.get("/v1/todo", headers=mine)
    assert listed.status_code == 200, listed.text[:300]
    return listed.json()["cards"]


async def test_asked_yes_no_split(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    day_id = part["days"][0]["id"]
    card = await _ask(api, part["coach"], part["event"], day_id, _wish())
    mine_cards = [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_request"]
    assert len(mine_cards) == 1
    seen = (await api.get(f"/v1/move-requests/{card['changeId']}", headers=part["mine"])).json()
    yes, no = part["kids"]
    answered = await api.post(
        f"/v1/move-requests/{card['changeId']}/answers",
        headers=keyed(part["mine"]),
        json={"version": seen["version"], "answers": [{"playerId": yes, "choice": "yes"}, {"playerId": no, "choice": "no"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    assert [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_request"] == []


async def test_moved_at_once_ok(api: httpx.AsyncClient) -> None:
    from app.domains.todo.service.todo_list import todo_cards

    part = await _setup(api)
    day_id = part["days"][0]["id"]
    card = await _move_now(api, part["coach"], part["event"], day_id, _wish())
    assert (card["state"], card["appliedBy"]) == ("applied", "move_now")
    [one] = [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"]
    assert one["id"] == f"move:{card['changeId']}"
    assert one["path"].startswith("/r/")
    [full] = [c for c in await todo_cards(db.db, part["parent"]) if c["kind"] == "move_ok"]
    assert full["r6"]["title"] == "Winter Junior Camp for Leo and Noah"
    assert full["r6"]["sessionKind"] == "camp"
    [action] = [a for a in one["actions"] if a["key"] == "ok"]
    assert action["command"] == "moves.okPlayers"
    assert action["request"]["path"] == f"/v1/move-requests/{card['changeId']}/ok"
    ok = await api.post(action["request"]["path"], headers=keyed(part["mine"]), json=action["request"]["body"])
    assert ok.status_code == 200, ok.text[:300]
    assert [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"] == []
    thread = (await api.get("/v1/todo/thread?includeDone=true", headers=part["mine"])).json()
    assert [d["id"] for d in thread["done"] if d.get("kind") == "move_ok"] == [one["id"]]


async def test_moved_twice_new_card(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    day_id = part["days"][0]["id"]
    first = await _move_now(api, part["coach"], part["event"], day_id, _wish())
    [one] = [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"]
    ok = await api.post(one["actions"][0]["request"]["path"], headers=keyed(part["mine"]), json=one["actions"][0]["request"]["body"])
    assert ok.status_code == 200, ok.text[:300]
    assert [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"] == []
    second = await _move_now(api, part["coach"], part["event"], day_id, _wish(day_shift=10))
    assert second["changeId"] != first["changeId"]
    [again] = [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"]
    assert again["id"] == f"move:{second['changeId']}"


async def test_two_families(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    detail = (await api.get(f"/v1/host/events/{part['event']}", headers=part["coach"])).json()
    _, other_mine, _ = await _family(api, part["event"], detail["options"][0]["id"], "Erin Bell", ["Maya Bell"])
    await _move_now(api, part["coach"], part["event"], part["days"][0]["id"], _wish())
    [one] = [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"]
    ok = await api.post(one["actions"][0]["request"]["path"], headers=keyed(part["mine"]), json=one["actions"][0]["request"]["body"])
    assert ok.status_code == 200, ok.text[:300]
    assert [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"] == []
    assert len([c for c in await _todos(api, other_mine) if c["kind"] == "move_ok"]) == 1


async def test_class_and_camp_together(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    lesson = await world.lesson(part["teacher"], kind="group", capacity=6, priceCents=0, audience="juniors", startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=keyed(part["mine"]), json={"sessionId": session["id"], "playerIds": part["kids"][:1], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    glimpse = await api.post("/v1/coach/move-preview", headers=part["coach"], json={"wish": {"sessionId": session["id"], "startTime": "19:00"}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    moved = await api.post(
        "/v1/coach/move-now",
        headers=keyed(part["coach"]),
        json={"wish": {"sessionId": session["id"], "startTime": "19:00"}, "version": glimpse.json()["version"], "reasonKey": "court_availability"},
    )
    assert moved.status_code == 200, moved.text[:400]
    await _move_now(api, part["coach"], part["event"], part["days"][0]["id"], _wish())
    cards = [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"]
    assert len(cards) == 2
    by_path = {c["path"][1]: c for c in cards}
    assert set(by_path) == {"b", "r"}
    assert by_path["b"]["id"] == f"move:{moved.json()['card']['changeId']}"
    [camp_action] = [a for a in by_path["r"]["actions"] if a["key"] == "ok"]
    assert by_path["r"]["id"] == f"move:{camp_action['input']['changeId']}"


async def test_cancelled_signup_drops_card(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    day_id = part["days"][0]["id"]
    await _move_now(api, part["coach"], part["event"], day_id, _wish())
    assert len([c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"]) == 1
    preview = await api.post("/v1/registrations/cancel-preview", headers=keyed(part["mine"]), json={"eventId": part["event"], "playerIds": part["kids"]})
    assert preview.is_success, preview.text[:300]
    gone = await api.post(
        "/v1/registrations/cancel",
        headers=keyed(part["mine"]),
        json={"eventId": part["event"], "playerIds": part["kids"], "reasonKey": "sick", "version": preview.json()["version"]},
    )
    assert gone.status_code == 200, gone.text[:400]
    assert [c for c in await _todos(api, part["mine"]) if c["kind"] == "move_ok"] == []
