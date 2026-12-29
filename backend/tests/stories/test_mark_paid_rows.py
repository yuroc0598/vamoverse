import re
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.stories import people


async def _series(teacher: dict, **changes: object) -> dict:
    return await world.lesson(
        teacher,
        kind="group",
        title="Junior Development",
        capacity=6,
        priceCents=3500,
        methods=["cash", "zelle"],
        startDate=world.in_days(2),
        startTime="18:00",
        **changes,
    )


async def test_mark_paid_records_method_and_money_row(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, thead)
    zelle = await api.patch("/v1/coach/pay-methods", headers=thead, json={"zelleContact": "coach@example.com"}, timeout=120.0)
    assert zelle.status_code == 200, zelle.text[:300]
    made = await _series(teacher)
    [methods] = await database.query("SELECT pay_methods AS m FROM offerings WHERE id = $1", [made["offering"]["id"]])
    assert set(methods["m"]) == {"cash", "zelle"}
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    leo, _ = await people.player("Leo Kim")
    booked = (await people.book(api, leo, session["id"], method="cash"))["booking"]
    await database.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    summary = await api.get("/v1/coach/money/summary", headers=thead, timeout=120.0)
    assert summary.status_code == 200, summary.text[:300]
    [owed] = summary.json()["owed"]
    assert re.match(r"^Mark Leo Kim’s \$35 for Junior Development on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2} paid\? How did they pay\?$", owed["markPaidConfirm"])
    roster = await api.get(f"/v1/coach/sessions/{session['id']}/roster", headers=thead, timeout=120.0)
    assert roster.status_code == 200, roster.text[:300]
    assert roster.json()["items"][0]["markPaidConfirm"] == owed["markPaidConfirm"]
    paid = await api.post(
        f"/v1/coach/bookings/{booked['id']}/mark-paid",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"method": "zelle"},
        timeout=120.0,
    )
    assert paid.status_code in (200, 201, 204), paid.text[:300]
    [row] = await database.query("SELECT pay_method AS m FROM bookings WHERE id = $1", [booked["id"]])
    assert row["m"] == "zelle"
    again = await api.get("/v1/coach/money/summary", headers=thead, timeout=120.0)
    assert again.status_code == 200, again.text[:300]
    [line] = again.json()["rows"]
    assert (line["whoText"], line["amountCents"], line["detail"]) == ("Leo Kim", 3500, "Marked paid · Zelle")
    assert re.match(r"^Junior Development", line["description"])


async def test_invited_roster_row_shows_no_payment(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    maya, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, maya)
    [player_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    created = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(3),
            "startTime": "18:00",
            "durationMinutes": 60,
            "forPlayerId": player_id["id"],
        },
        timeout=120.0,
    )
    assert created.status_code in (200, 201), created.text[:300]
    roster = await api.get(f"/v1/coach/sessions/{created.json()['sessionId']}/roster", headers=thead, timeout=120.0)
    assert roster.status_code == 200, roster.text[:300]
    [row] = roster.json()["items"]
    assert row["status"] == "invited"
    assert (row["paymentText"], row["markPaidConfirm"], row["owedCents"]) == (None, None, 0)
    assert row["actions"]["markPaid"] is False
