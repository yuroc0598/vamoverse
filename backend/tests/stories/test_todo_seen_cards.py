from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _claim_card(api: httpx.AsyncClient, coach: dict[str, str]) -> dict:
    listed = await api.get("/v1/todo", headers=coach)
    assert listed.status_code == 200, listed.text[:200]
    return next(c for c in listed.json()["cards"] if c["kind"] == "claim")


async def _report(api: httpx.AsyncClient, teacher: dict, name: str) -> None:
    lesson = await world.lesson(teacher, kind="group", capacity=40, priceCents=500, methods=["cash", "venmo"])
    mine = await on_the_phone(await world.player(name))
    made = await api.post("/v1/bookings", headers=_new(mine), json={"sessionId": await _session_id(lesson["offering"]["id"]), "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    sent = await api.post(f"/v1/bookings/{made.json()['booking']['id']}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]


async def test_claim_card_finishes_with_seen_cents(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    setup = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert setup.status_code == 200, setup.text[:200]
    await _report(api, teacher, "Sam Seen")
    card = await _claim_card(api, coach)
    item = await api.get(f"/v1/todo/items/{card['id']}", headers=coach)
    assert (item.status_code, item.json()["state"]) == (200, "open")
    ask = next(a for a in card["actions"] if a["style"] == "primary")["request"]
    assert ask["body"]["seenCents"] == 500
    done = await api.request(ask["method"], ask["path"], headers=_new(coach), json=ask["body"])
    assert done.status_code in (200, 201), done.text[:200]
    item = await api.get(f"/v1/todo/items/{card['id']}", headers=coach)
    assert (item.status_code, item.json()["state"]) == (200, "done")


async def test_claim_card_finishes_without_seen_cents(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    setup = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert setup.status_code == 200, setup.text[:200]
    await _report(api, teacher, "Nadia Noseen")
    card = await _claim_card(api, coach)
    ask = next(a for a in card["actions"] if a["style"] == "primary")["request"]
    body = {k: v for k, v in ask["body"].items() if k != "seenCents"}
    done = await api.request(ask["method"], ask["path"], headers=_new(coach), json=body)
    assert done.status_code in (200, 201), done.text[:200]
    item = await api.get(f"/v1/todo/items/{card['id']}", headers=coach)
    assert (item.status_code, item.json()["state"]) == (200, "done")
