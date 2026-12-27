from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.bookings.service import roster as roster_svc
from app.domains.events.service import host as host_svc
from app.domains.students.service import student_page as student_svc
from tests import world
from tests.api.people import on_the_phone


async def _bill(api: httpx.AsyncClient, teacher: dict, person: dict) -> tuple[str, str]:
    group = await world.lesson(teacher, priceCents=5000, methods=["venmo", "cash"])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers={**await on_the_phone(person), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:200]
    return made.json()["booking"]["id"], session["id"]


async def _ledger_actions(api: httpx.AsyncClient, teacher: dict, booking_id: str) -> tuple[list[str], int]:
    ledger = (await api.get("/v1/money/ledger", headers=await on_the_phone(teacher))).json()
    [row] = [r for r in ledger["pending"] if r["ref"] == booking_id]
    return [a["key"] for a in row["actions"]], row["amountCents"]


async def _block_provider(teacher: dict, person: dict) -> None:
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], person["userId"]])


async def _block_user(person: dict, teacher: dict) -> None:
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [person["userId"], teacher["userId"]])


async def _unblock(teacher: dict, person: dict) -> None:
    await _db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [teacher["providerId"], person["userId"]])
    await _db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [person["userId"], teacher["userId"]])


async def test_money_hides_remind_when_blocked(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    person = await world.player()
    booking_id, _ = await _bill(api, teacher, person)
    keys, amount = await _ledger_actions(api, teacher, booking_id)
    assert "remind" in keys and amount == 5000, (keys, amount)
    await _block_provider(teacher, person)
    keys, amount = await _ledger_actions(api, teacher, booking_id)
    assert "remind" not in keys and amount == 5000, (keys, amount)
    await _unblock(teacher, person)
    keys, _ = await _ledger_actions(api, teacher, booking_id)
    assert "remind" in keys, keys
    await _block_user(person, teacher)
    keys, amount = await _ledger_actions(api, teacher, booking_id)
    assert "remind" not in keys and amount == 5000, (keys, amount)
    await _unblock(teacher, person)
    keys, _ = await _ledger_actions(api, teacher, booking_id)
    assert "remind" in keys, keys


async def test_lesson_menu_hides_remind_when_blocked(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    person = await world.player()
    _, session_id = await _bill(api, teacher, person)

    async def _remind() -> tuple[bool, bool, list[str]]:
        [entry] = await roster_svc.list_roster(_db.db, teacher["providerId"], session_id)
        return entry["canRemind"], entry["actions"]["remind"], entry["allowed"]

    can, action, allowed = await _remind()
    assert (can, action, "remind" in allowed) == (True, True, True)
    await _block_provider(teacher, person)
    can, action, allowed = await _remind()
    assert (can, action, "remind" in allowed) == (False, False, False)
    await _unblock(teacher, person)
    can, action, allowed = await _remind()
    assert (can, action, "remind" in allowed) == (True, True, True)
    await _block_user(person, teacher)
    can, action, allowed = await _remind()
    assert (can, action, "remind" in allowed) == (False, False, False)


async def test_camp_menu_hides_remind_when_blocked(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    person = await world.player()
    kid = await world.junior(person, "Noah Blocks", 2016)
    camp = await world.camp(teacher, audience="all", methods=["venmo"], options=[{"label": "Whole camp", "priceCents": 30000}])
    await world.registered(person, camp, playerId=kid["id"])
    actor = {"userId": teacher["userId"], "providerId": teacher["providerId"]}

    async def _remind() -> bool:
        rows = await host_svc.list_event_registrations(_db.db, actor, camp["event"]["id"], None)  # type: ignore[arg-type]
        assert rows, "no signup rows"
        return rows[0]["actions"]["remind"]

    assert await _remind() is True
    await _block_provider(teacher, person)
    assert await _remind() is False
    await _unblock(teacher, person)
    assert await _remind() is True
    await _block_user(person, teacher)
    assert await _remind() is False


async def test_student_page_keeps_debt_when_blocked(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    person = await world.player()
    kid = await world.junior(person, "Noah Blocks", 2016)
    group = await world.lesson(teacher, audience="all", priceCents=5000, methods=["venmo"])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    await world.booked(person, session["id"], playerIds=[kid["id"]])

    async def _owed() -> tuple[int, str]:
        page = await student_svc.get_student(_db.db, teacher["providerId"], kid["id"])
        rows = page["notPaid"]["rows"]
        assert rows, "no owed rows"
        return rows[0]["amountCents"], rows[0]["path"]

    amount, path = await _owed()
    assert amount == 5000 and path, (amount, path)
    await _block_provider(teacher, person)
    amount, path = await _owed()
    assert amount == 5000 and path, (amount, path)
    await _block_user(person, teacher)
    amount, path = await _owed()
    assert amount == 5000 and path, (amount, path)
