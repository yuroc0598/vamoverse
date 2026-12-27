from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def test_one_order_joins_open_bill_lines(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2014)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    dave = await on_the_phone(parent)
    start = (date.today() + timedelta(days=5)).isoformat()
    end = (date.today() + timedelta(days=6)).isoformat()
    made = await world.camp(
        teacher,
        locationName="Central Park Courts",
        title="Winter Junior Camp",
        audience="all",
        schedule={"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        methods=["cash"],
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    event_id, option_id = made["event"]["id"], made["options"][0]["id"]
    regs = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert regs.status_code == 201, regs.text[:300]
    rows = await db.db.query("SELECT order_id FROM event_registrations WHERE event_id = $1 ORDER BY player_name", [event_id])
    assert len(rows) == 2 and rows[0]["order_id"] and rows[0]["order_id"] == rows[1]["order_id"], rows
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    seen = await api.get(f"/v1/host/events/{event_id}/days/{day['id']}/cancel-preview", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    [dave_row] = [f for f in seen.json()["question"]["families"] if f["name"].startswith("Dave")]
    assert dave_row["lines"] == [
        {"way": "open", "method": None, "amountCents": 15000, "priceCents": None, "cardFeeCents": None, "lessons": None, "orderId": rows[0]["order_id"]}
    ]
