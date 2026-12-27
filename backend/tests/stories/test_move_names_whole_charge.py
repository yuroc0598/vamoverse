import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.test_move_requests import _ask, _coach, _family, _pay, _preview, _session_ids


async def _class_by_card(api: httpx.AsyncClient, timing: str) -> tuple[dict[str, str], dict[str, str], str, list[str]]:
    teacher, coach = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=3000, methods=["card"], cardTiming=timing, audience="juniors", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    _, mine, noah, leo = await _family(api)
    made = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session_id, "playerIds": [noah, leo], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    rows = await db.db.query("SELECT id, status FROM bookings ORDER BY player_name DESC")
    if rows[0]["status"] == "held":
        await _pay(api, mine, rows[0]["id"])
    return coach, mine, session_id, [r["id"] for r in rows]


async def _said(api: httpx.AsyncClient, coach: dict[str, str], mine: dict[str, str], session_id: str) -> list[str]:
    asked = await _ask(api, coach, session_id, await _preview(api, coach, session_id))
    assert asked.status_code == 201, asked.text[:300]
    seen = await api.get(f"/v1/move-requests/{asked.json()['card']['changeId']}", headers=mine)
    assert seen.status_code == 200, seen.text[:300]
    return [b["ifAccepts"]["long"] for b in seen.json()["dates"][0]["bookings"] if b["state"] == "booked"]


async def test_accept_names_both_children_on_one_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, mine, session_id, [noah, _leo] = await _class_by_card(api, "day_before")
    planned = (await api.get(f"/v1/bookings/{noah}", headers=mine)).json()["plannedCharge"]
    assert planned["totalCents"] == 6211
    said = await _said(api, coach, mine, session_id)
    assert len(said) == 2 and all(" $62.11 is charged to your card then." in line for line in said), said


async def test_accept_leaves_out_a_child_who_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, mine, session_id, [noah, leo] = await _class_by_card(api, "day_before")
    gone = await api.post(f"/v1/bookings/{noah}/cancel", headers=keyed(mine), json={"reasonKey": "sick"})
    assert gone.is_success, gone.text[:300]
    [left] = await db.db.query("SELECT price_cents + fee_share_cents AS total FROM bookings WHERE id = $1", [leo])
    [said] = await _said(api, coach, mine, session_id)
    assert f" ${left['total'] / 100:.2f} is charged to your card then." in said


async def test_accept_says_nothing_of_a_card_charged_after_the_lesson(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, mine, session_id, _ = await _class_by_card(api, "after_session")
    said = await _said(api, coach, mine, session_id)
    assert len(said) == 2 and not any("charged" in line for line in said), said
