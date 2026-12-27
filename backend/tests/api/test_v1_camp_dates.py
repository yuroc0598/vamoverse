from __future__ import annotations

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _setup(name: str, option_price: int = 0) -> tuple[dict, dict, dict]:
    teacher = await world.coach("Camp Carl")
    payer = await world.player(name)
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    made = await world.camp(
        teacher,
        options=[{"label": "Whole camp", "priceCents": option_price}],
        methods=["venmo"] if option_price > 0 else [],
    )
    await world.registered(payer, made)
    return teacher, payer, made


async def _cancel_days(event_id: str, n: int) -> None:
    await db.db.query(
        "UPDATE event_days SET status = 'cancelled' WHERE id IN (SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT $2)",
        [event_id, n],
    )


async def _pages(api: httpx.AsyncClient, teacher: dict, payer: dict, event_id: str) -> tuple[dict, dict, dict, dict]:
    coach = await on_the_phone(teacher)
    mine = await on_the_phone(payer)
    student = await api.get(f"/v1/coach/clients/{payer['playerId']}", headers=coach)
    assert student.status_code == 200, student.text[:300]
    person = await api.get(f"/v1/coach/players/{payer['playerId']}", headers=coach)
    assert person.status_code == 200, person.text[:300]
    threads = await api.get("/v1/threads", headers=mine)
    assert threads.status_code == 200, threads.text[:300]
    money = await api.get("/v1/money/ledger", headers=coach)
    assert money.status_code == 200, money.text[:300]
    return student.json(), person.json(), threads.json(), money.json()


def _camp_row(student: dict, event_id: str) -> dict:
    [row] = [c for c in student["camps"] if c["eventId"] == event_id]
    return row


async def test_camp_dates_one_day_left(api: httpx.AsyncClient) -> None:
    teacher, payer, made = await _setup("One Olga")
    event_id = made["event"]["id"]
    await _cancel_days(event_id, 2)
    student, person, threads, _ = await _pages(api, teacher, payer, event_id)
    row = _camp_row(student, event_id)
    assert row["over"] is False
    assert row["statusLabel"] == "Signed up"
    assert row["dateText"]
    coming = person["comingUp"]["rows"] if isinstance(person.get("comingUp"), dict) else person["comingUp"]
    assert any(r.get("eventId") == event_id for r in coming)
    [thread] = [t for t in threads["items"] if t["kind"] == "event"]
    assert thread["subtitle"]


async def test_camp_dates_no_day_left(api: httpx.AsyncClient) -> None:
    teacher, payer, made = await _setup("Nix Ned")
    event_id = made["event"]["id"]
    await _cancel_days(event_id, 3)
    student, person, threads, _ = await _pages(api, teacher, payer, event_id)
    row = _camp_row(student, event_id)
    assert row["over"] is True
    assert row["statusLabel"] == "Cancelled"
    assert row["dateText"]
    coming = person["comingUp"]["rows"] if isinstance(person.get("comingUp"), dict) else person["comingUp"]
    assert all(r.get("eventId") != event_id for r in coming)
    [thread] = [t for t in threads["items"] if t["kind"] == "event"]
    assert thread["subtitle"]


async def test_camp_dates_whole_camp_cancelled(api: httpx.AsyncClient) -> None:
    teacher, payer, made = await _setup("Wally Holt", option_price=5000)
    event_id = made["event"]["id"]
    await db.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [event_id])
    await _cancel_days(event_id, 3)
    student, person, threads, money = await _pages(api, teacher, payer, event_id)
    row = _camp_row(student, event_id)
    assert row["over"] is True
    assert row["statusLabel"] == "Cancelled"
    assert row["dateText"]
    coming = person["comingUp"]["rows"] if isinstance(person.get("comingUp"), dict) else person["comingUp"]
    assert all(r.get("eventId") != event_id for r in coming)
    [thread] = [t for t in threads["items"] if t["kind"] == "event"]
    assert thread["subtitle"]
    assert money["pending"] is not None
