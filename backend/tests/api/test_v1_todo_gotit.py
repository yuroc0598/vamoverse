from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach(api: httpx.AsyncClient):
    import re

    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=_new(headers), json={"answer": "ok"})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher


async def _thread(api: httpx.AsyncClient, phone: dict[str, str]) -> dict:
    answer = await api.get("/v1/todo/thread", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def _connect(api: httpx.AsyncClient, teacher, parent: dict) -> None:
    feeder = await world.lesson(teacher, kind="group", capacity=40, audience="all", startDate=world.in_days(9))
    [frow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    first = await api.post("/v1/bookings", headers=_new(await on_the_phone(parent)), json={"sessionId": frow["id"]})
    assert first.status_code == 201, first.text[:300]


async def test_claim_got_it_asks_reported_amount(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(2))
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    sent = await api.post(f"/v1/coach/sessions/{row['id']}/invites", headers=_new(coach), json={"playerId": me["id"]})
    assert sent.status_code == 201, sent.text[:300]
    bid = sent.json()["bookingId"]
    answer = await api.post(f"/v1/bookings/{bid}/accept-invite", headers=_new(phone), json={"method": "venmo"})
    assert answer.status_code == 200, answer.text[:300]
    reported = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(phone), json={"method": "venmo"})
    assert reported.status_code == 200, reported.text[:300]
    await db.db.query("UPDATE bookings SET price_cents = 11000 WHERE id = $1", [bid])
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"claim:{bid}"]
    yes = next(a for a in item["actions"] if a["key"] == "yes")
    assert yes["confirm"] is not None
    assert yes["confirm"]["text"].startswith("Received $90 from Maya by Venmo for ")
    assert yes["confirm"]["text"].endswith("?")
    assert "$110" not in yes["confirm"]["text"]
    assert yes["confirm"]["confirmLabel"] == "Mark received"


async def test_check_got_it_asks(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.core import clock
    from app.domains.payments.service.claim_checks import open_claim_check

    teacher = await _verified_coach(api)
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [_me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(3))
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"]})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"] if "booking" in made.json() else made.json()["id"]
    await open_claim_check(
        db.db,
        {
            "providerId": teacher["providerId"],
            "target": {"bookingId": bid},
            "claimCents": 9000,
            "method": "venmo",
            "claimedAt": clock.now(),
            "backCents": 0,
            "reason": "never came",
        },
    )
    thread = await _thread(api, coach)
    checks = [i for i in thread["open"] if i["kind"] == "claim_check"]
    assert checks != []
    yes = next(a for a in checks[0]["actions"] if a["key"] == "yes")
    assert yes["confirm"] is not None
    assert yes["confirm"]["text"].startswith("Received $90 from Maya by Venmo for ")
    assert yes["confirm"]["confirmLabel"] == "Mark received"
