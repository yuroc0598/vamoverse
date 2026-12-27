from __future__ import annotations

import httpx

from app.core import db
from app.domains.payments.service.camp_day_text import camp_days_text
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> dict:
    teacher = await world.coach("Pay Diem")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _camp(teacher: dict, start: str, end: str, label: str = "Whole camp") -> dict:
    return await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="all",
        methods=["venmo"],
        schedule={"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": label, "priceCents": 5000}],
    )


async def _pay_texts(api: httpx.AsyncClient, parent: dict) -> list[str]:
    seen = await api.get("/v1/todo", headers=await on_the_phone(parent))
    assert seen.status_code == 200, seen.text[:300]
    return [c["text"] for c in seen.json()["cards"] if c["kind"] == "pay"]


async def test_todo_pay_names_both_days(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Pay")
    noah = await world.junior(parent, "Noah Pay", 2016)
    leo = await world.junior(parent, "Leo Pay", 2017)
    made = await _camp(teacher, world.in_days(2), world.in_days(4))
    await world.registered(parent, made, playerId=noah["id"])
    await world.registered(parent, made, playerId=leo["id"])
    days = await db.db.query("SELECT date::text AS d FROM event_days WHERE event_id = $1 ORDER BY date", [made["event"]["id"]])
    assert len(days) == 3
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE event_id = $1 AND date = $2", [made["event"]["id"], days[1]["d"]])
    texts = await _pay_texts(api, parent)
    assert len(texts) == 2
    live = await db.db.query(
        "SELECT d.starts_at AS \"startsAt\" FROM event_days d WHERE d.event_id = $1 AND d.status = 'scheduled' ORDER BY d.starts_at", [made["event"]["id"]]
    )
    [ev] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [made["event"]["id"]])
    want = camp_days_text([r["startsAt"] for r in live], ev["timezone"])
    assert all(want in t for t in texts), texts


async def test_todo_pay_one_day(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Solo")
    kid = await world.junior(parent, "Solo Pay", 2016)
    made = await _camp(teacher, world.in_days(2), world.in_days(2))
    await world.registered(parent, made, playerId=kid["id"])
    texts = await _pay_texts(api, parent)
    assert len(texts) == 1
    assert " on " in texts[0] and " and " not in texts[0].rsplit(" on ", 1)[1], texts[0]


async def test_todo_pay_two_children_different_days(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Split")
    noah = await world.junior(parent, "Noah Split", 2016)
    leo = await world.junior(parent, "Leo Split", 2017)
    made = await _camp(teacher, world.in_days(2), world.in_days(4))
    noah_reg = await world.registered(parent, made, playerId=noah["id"])
    leo_reg = await world.registered(parent, made, playerId=leo["id"])
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date", [made["event"]["id"]])
    await db.db.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [noah_reg["registration"]["id"], [days[0]["id"]]])
    await db.db.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [leo_reg["registration"]["id"], [days[2]["id"]]])
    texts = await _pay_texts(api, parent)
    assert len(texts) == 2
    assert all(" on " in t for t in texts)
