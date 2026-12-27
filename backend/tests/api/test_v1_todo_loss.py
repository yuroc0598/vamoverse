import re
from uuid import uuid4

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach(api: httpx.AsyncClient):
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=_new(headers), json={"answer": "ok"})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher


async def _thread(api: httpx.AsyncClient, phone: dict[str, str], done: bool = False) -> dict:
    query = "?includeDone=true" if done else ""
    answer = await api.get(f"/v1/todo/thread{query}", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def _connect(api: httpx.AsyncClient, teacher, parent: dict) -> None:
    feeder = await world.lesson(teacher, kind="group", capacity=40, audience="all", startDate=world.in_days(9))
    [frow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    first = await api.post("/v1/bookings", headers=_new(await on_the_phone(parent)), json={"sessionId": frow["id"]})
    assert first.status_code == 201, first.text[:300]


async def _invite(api: httpx.AsyncClient, teacher, parent: dict, player_id: str, day: int, methods: list[str]) -> str:
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=methods, startDate=world.in_days(day))
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    sent = await api.post(f"/v1/coach/sessions/{row['id']}/invites", headers=_new(await on_the_phone(teacher)), json={"playerId": player_id})
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["bookingId"]


async def _pending(user_id: str) -> int:
    [row] = await db.db.query("SELECT count(*) AS n FROM todo_pending_completions WHERE user_id = $1", [user_id])
    return int(row["n"])


def _miss_watch(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.domains.todo.service.todo_completion as completion

    monkeypatch.setattr(completion, "WATCH_BUDGET_MS", 0)


def _miss_record(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.domains.todo.service.todo_completion as completion

    monkeypatch.setattr(completion, "RECORD_BUDGET_MS", 0)


async def test_missed_watch_still_lands_in_done(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    bid = await _invite(api, teacher, parent, me["id"], 2, ["venmo"])
    _miss_watch(monkeypatch)
    refused = await api.post(f"/v1/bookings/{bid}/decline-invite", headers=_new(phone), json={})
    assert refused.status_code == 200, refused.text[:300]
    assert await _pending(parent["userId"]) == 1
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"invite:{bid}"]
    assert finished["outcome"] == "Declined the invite from Alex"
    assert await _pending(parent["userId"]) == 0


async def test_missed_record_still_lands_in_done(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    bid = await _invite(api, teacher, parent, me["id"], 3, ["venmo"])
    _miss_record(monkeypatch)
    refused = await api.post(f"/v1/bookings/{bid}/decline-invite", headers=_new(phone), json={})
    assert refused.status_code == 200, refused.text[:300]
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"invite:{bid}"]
    assert finished["outcome"] == "Declined the invite from Alex"
    assert await _pending(parent["userId"]) == 0


async def test_rolled_back_answer_writes_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.todo.service.pending_cards import enqueue_pending

    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    bid = await _invite(api, teacher, parent, me["id"], 4, ["venmo"])
    await enqueue_pending(parent["userId"], "bookings.declineInvite", {"bookingId": bid}, None)
    full = await _thread(api, phone, done=True)
    assert [i for i in full["done"] if i["id"] == f"invite:{bid}"] == []
    assert [i for i in full["open"] if i["id"] == f"invite:{bid}"] != []
    assert await _pending(parent["userId"]) == 0


async def test_two_done_reads_write_once(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    bid = await _invite(api, teacher, parent, me["id"], 5, ["venmo"])
    _miss_watch(monkeypatch)
    refused = await api.post(f"/v1/bookings/{bid}/decline-invite", headers=_new(phone), json={})
    assert refused.status_code == 200, refused.text[:300]
    first = await _thread(api, phone, done=True)
    second = await _thread(api, phone, done=True)
    assert len([i for i in first["done"] if i["id"] == f"invite:{bid}"]) == 1
    assert len([i for i in second["done"] if i["id"] == f"invite:{bid}"]) == 1
    [row] = await db.db.query("SELECT count(*) AS n FROM todo_done WHERE user_id = $1 AND item_id = $2", [parent["userId"], f"invite:{bid}"])
    assert int(row["n"]) == 1


async def test_missed_card_settle_still_lands_in_done(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    bid = await _invite(api, teacher, parent, me["id"], 6, ["card"])
    answer = await api.post(f"/v1/bookings/{bid}/accept-invite", headers=_new(phone), json={"method": "card"})
    assert answer.status_code == 200, answer.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", answer.json()["checkoutUrl"]).group(1)
    _miss_watch(monkeypatch)
    paid = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert paid.status_code == 200, paid.text[:300]
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"invite:{bid}"]
    assert finished["outcome"].startswith("Paid Alex ")
    assert await _pending(parent["userId"]) == 0


async def test_missed_mark_sent_still_lands_in_done(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    bid = await _invite(api, teacher, parent, me["id"], 7, ["venmo"])
    answer = await api.post(f"/v1/bookings/{bid}/accept-invite", headers=_new(phone), json={"method": "venmo"})
    assert answer.status_code == 200, answer.text[:300]
    _miss_watch(monkeypatch)
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(phone), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"pay:{bid}"]
    assert finished["outcome"] == "Reported $90 sent · waiting for Alex"
    assert await _pending(parent["userId"]) == 0


async def test_missed_move_answer_still_lands_in_done(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"]})
    assert made.status_code == 201, made.text[:300]
    coach = await on_the_phone(teacher)
    wish = {"sessionId": row["id"], "startTime": "19:00"}
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=_new(coach),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "court_availability", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["card"]["changeId"]
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    accept = next(a for a in item["actions"] if a["key"] == "accept")
    _miss_watch(monkeypatch)
    done = await api.post(accept["request"]["path"], headers=_new(phone), json=accept["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"move_request:{change_id}:{me['id']}"]
    assert finished["outcome"].startswith("You accepted")
    assert await _pending(parent["userId"]) == 0
