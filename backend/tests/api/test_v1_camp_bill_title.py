from __future__ import annotations

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _setup(kind: str, title: str, label: str, child: str) -> tuple[dict, dict, dict, dict]:
    teacher = await world.coach("Bill Titus")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Pam Parent")
    kid = await world.junior(parent, child, 2016)
    option: dict = {"label": label, "priceCents": 5000}
    if kind == "match":
        option["division"] = {"format": "doubles", "gender": "open"}
        option["capacity"] = 16
    made = await world.camp(
        teacher,
        kind=kind,
        title=title,
        audience="all",
        methods=["venmo"],
        options=[option],
    )
    await world.registered(parent, made, playerId=kid["id"])
    return teacher, parent, kid, made


async def _titles(api: httpx.AsyncClient, teacher: dict, parent: dict, kid: dict, event_id: str) -> tuple[str, str, str, str]:
    mine = await on_the_phone(parent)
    topay = await api.get("/v1/payments/to-pay", headers=mine)
    assert topay.status_code == 200, topay.text[:300]
    [item] = [i for i in topay.json()["items"] if i["registrationId"] is not None]
    ledger = await api.get("/v1/money/ledger", headers=await on_the_phone(teacher))
    assert ledger.status_code == 200, ledger.text[:300]
    [pending] = [r for r in ledger.json()["pending"] if r.get("registrationId") or r.get("ref")]
    student = await api.get(f"/v1/coach/clients/{kid['id']}", headers=await on_the_phone(teacher))
    assert student.status_code == 200, student.text[:300]
    [camp] = [c for c in student.json()["camps"] if c["eventId"] == event_id]
    return item["title"], item["whose"], pending["title"], camp["title"]


async def test_camp_bill_is_name_and_children(api: httpx.AsyncClient) -> None:
    teacher, parent, kid, made = await _setup("camp", "Winter Junior Camp", "All 3 days", "Ava Bill")
    title, whose, pending, camp = await _titles(api, teacher, parent, kid, made["event"]["id"])
    assert title == "Winter Junior Camp"
    assert whose == "Ava"
    assert pending == "Winter Junior Camp · Ava"
    assert camp == "Winter Junior Camp"


async def test_tournament_bill_keeps_division(api: httpx.AsyncClient) -> None:
    teacher, parent, kid, made = await _setup("match", "Spring Open", "3.5 Doubles", "Noah Bill")
    title, whose, pending, camp = await _titles(api, teacher, parent, kid, made["event"]["id"])
    assert title == "Spring Open · 3.5 Doubles"
    assert whose == "Noah"
    assert pending == "Spring Open · 3.5 Doubles · Noah"
    assert camp == "Spring Open · 3.5 Doubles"
