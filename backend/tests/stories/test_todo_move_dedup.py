import datetime
import re

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict[str, str]]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={"answer": "ok"})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher, headers


async def _offering(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> str:
    start = (datetime.date.today() + datetime.timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Junior Development",
            "audience": "juniors",
            "capacity": 6,
            "priceCents": 5500,
            "methods": ["card"],
            "startDate": start,
            "repeatWeekdays": [0],
            "endDate": (datetime.date.today() + datetime.timedelta(days=16)).isoformat(),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.status_code == 201, offered.text[:300]
    return offered.json()["offering"]["id"]


async def _family(api: httpx.AsyncClient, name: str, kids: list[str]) -> tuple[dict, dict[str, str], list[str]]:
    parent = await world.player(name)
    ids = [(await world.junior(parent, kid, 2015))["id"] for kid in kids]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [ids])
    return parent, await on_the_phone(parent), ids


async def _pay(api: httpx.AsyncClient, mine: dict[str, str], booking_id: str) -> None:
    checkout = await api.post(f"/v1/bookings/{booking_id}/checkout", headers=keyed(mine), json={"answer": "ok"})
    assert checkout.status_code == 200, checkout.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:300]


async def _setup(api: httpx.AsyncClient, kids: list[str] | None = None) -> dict:
    _, coach_headers = await _coach(api)
    offering_id = await _offering(api, coach_headers)
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    session_ids = [r["id"] for r in rows[:2]]
    assert len(session_ids) == 2
    parent, mine, kid_ids = await _family(api, "Dave Kim", kids or ["Noah Kim"])
    for session_id in session_ids:
        made = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session_id, "playerIds": kid_ids, "method": "card"})
        assert made.status_code == 201, made.text[:300]
        await _pay(api, mine, made.json()["booking"]["id"])
    return {"coach": coach_headers, "mine": mine, "sessions": session_ids, "kids": kid_ids, "parent": parent}


async def _move_now(
    api: httpx.AsyncClient, coach_headers: dict[str, str], session_id: str, scope: str = "one", start_time: str = "19:00", **extra: object
) -> dict:
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "scope": scope, "startTime": start_time}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    moved = await api.post(
        "/v1/coach/move-now",
        headers=keyed(coach_headers),
        json={
            "wish": {"sessionId": session_id, "scope": scope, "startTime": start_time},
            "version": glimpse.json()["version"],
            "reasonKey": "court_availability",
            **extra,
        },
    )
    assert moved.status_code == 200, moved.text[:400]
    return moved.json()["card"]


async def _moves(api: httpx.AsyncClient, mine: dict[str, str]) -> list[dict]:
    listed = await api.get("/v1/todo", headers=mine)
    assert listed.status_code == 200, listed.text[:300]
    return [c for c in listed.json()["cards"] if c["kind"] == "move_ok"]


async def _ok(api: httpx.AsyncClient, mine: dict[str, str], card: dict) -> httpx.Response:
    [action] = [a for a in card["actions"] if a["key"] == "ok"]
    assert action["command"] == "moves.okPlayers"
    request = action["request"]
    return await api.post(f"{request['path']}", headers=keyed(mine), json=request["body"])


async def test_two_dates_one_card_ok_clears(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    card = await _move_now(api, part["coach"], part["sessions"][0], "from_then_on")
    assert (card["state"], card["appliedBy"]) == ("applied", "move_now")
    [one] = await _moves(api, part["mine"])
    assert one["id"] == f"move:{card['changeId']}"
    [action] = [a for a in one["actions"] if a["key"] == "ok"]
    assert action["input"]["playerIds"] == part["kids"]
    assert action["request"] == {
        "method": "POST",
        "path": f"/v1/move-requests/{card['changeId']}/ok",
        "body": {"version": action["input"]["version"], "playerIds": part["kids"]},
    }
    ok = await _ok(api, part["mine"], one)
    assert ok.status_code == 200, ok.text[:300]
    assert await _moves(api, part["mine"]) == []
    thread = (await api.get("/v1/todo/thread?includeDone=true", headers=part["mine"])).json()
    assert [d["id"] for d in thread["done"] if d.get("kind") == "move_ok"] == [one["id"]]
    again = await _ok(api, part["mine"], one)
    assert again.status_code == 200, again.text[:300]
    assert await _moves(api, part["mine"]) == []


async def test_two_children_one_card(api: httpx.AsyncClient) -> None:
    part = await _setup(api, ["Noah Kim", "Leo Kim"])
    await _move_now(api, part["coach"], part["sessions"][0], "from_then_on")
    [one] = await _moves(api, part["mine"])
    from app.domains.todo.service.todo_list import todo_cards

    [full] = [c for c in await todo_cards(db.db, part["parent"]) if c["kind"] == "move_ok"]
    assert full["r6"]["title"] == "Junior Development for Leo and Noah"
    assert "Leo and Noah keep the spots." in full["r6"]["rule"]
    assert sorted(p["playerId"] for p in full["r6"]["people"]) == sorted(part["kids"])
    ok = await _ok(api, part["mine"], one)
    assert ok.status_code == 200, ok.text[:300]
    assert [p["answer"] for p in ok.json()["players"]] == ["seen", "seen"]
    assert await _moves(api, part["mine"]) == []


async def test_two_changes_two_cards(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    first = await _move_now(api, part["coach"], part["sessions"][0], "one")
    second = await _move_now(api, part["coach"], part["sessions"][1], "one")
    assert first["changeId"] != second["changeId"]
    cards = await _moves(api, part["mine"])
    assert sorted(c["id"] for c in cards) == sorted([f"move:{first['changeId']}", f"move:{second['changeId']}"])


async def test_moved_again_old_ok_conflicts(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    first = await _move_now(api, part["coach"], part["sessions"][0], "one")
    seen = (await api.get(f"/v1/move-requests/{first['changeId']}", headers=part["mine"])).json()
    second = await _move_now(api, part["coach"], part["sessions"][0], "one", start_time="20:00")
    assert second["changeId"] != first["changeId"]
    cards = await _moves(api, part["mine"])
    assert [c["id"] for c in cards] == [f"move:{second['changeId']}"]
    stale = await api.post(
        f"/v1/move-requests/{first['changeId']}/ok", headers=keyed(part["mine"]), json={"version": seen["version"], "playerIds": part["kids"]}
    )
    assert stale.status_code == 409, stale.text[:300]
    assert stale.json()["error"]["details"]["card"]["changeId"] == first["changeId"]
    assert [c["id"] for c in await _moves(api, part["mine"])] == [f"move:{second['changeId']}"]


async def test_other_family_untouched(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    _other_parent, other_mine, other_kids = await _family(api, "Erin Bell", ["Maya Bell"])
    for session_id in part["sessions"]:
        made = await api.post("/v1/bookings", headers=keyed(other_mine), json={"sessionId": session_id, "playerIds": other_kids, "method": "card"})
        assert made.status_code == 201, made.text[:300]
        await _pay(api, other_mine, made.json()["booking"]["id"])
    await _move_now(api, part["coach"], part["sessions"][0], "from_then_on")
    [one] = await _moves(api, part["mine"])
    ok = await _ok(api, part["mine"], one)
    assert ok.status_code == 200, ok.text[:300]
    assert await _moves(api, part["mine"]) == []
    assert len(await _moves(api, other_mine)) == 1


async def test_chat_ok_empties_todo(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    card = await _move_now(api, part["coach"], part["sessions"][0], "from_then_on")
    assert len(await _moves(api, part["mine"])) == 1
    seen = (await api.get(f"/v1/move-requests/{card['changeId']}", headers=part["mine"])).json()
    ok = await api.post(f"/v1/move-requests/{card['changeId']}/ok", headers=keyed(part["mine"]), json={"version": seen["version"], "playerIds": part["kids"]})
    assert ok.status_code == 200, ok.text[:300]
    assert await _moves(api, part["mine"]) == []


async def test_todo_ok_removes_chat_ok(api: httpx.AsyncClient) -> None:
    part = await _setup(api)
    card = await _move_now(api, part["coach"], part["sessions"][0], "from_then_on")
    [one] = await _moves(api, part["mine"])
    ok = await _ok(api, part["mine"], one)
    assert ok.status_code == 200, ok.text[:300]
    fresh = (await api.get(f"/v1/move-requests/{card['changeId']}", headers=part["mine"])).json()
    assert [p["answer"] for p in fresh["players"]] == ["seen"]
    assert all("ok" not in p["allowed"] for p in fresh["players"])
