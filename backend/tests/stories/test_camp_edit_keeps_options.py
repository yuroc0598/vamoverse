import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def test_edit_read_and_save_keep_stored_options(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    camp = await world.camp(
        teacher,
        methods=["cash"],
        audience="juniors",
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[
            {"label": "Mon Dec 21", "priceCents": 7500},
            {"label": "Tue Dec 22", "priceCents": 7500},
            {"label": "Wed Dec 23", "priceCents": 7500},
            {"label": "All 3 days", "priceCents": 15000},
        ],
    )
    event_id = camp["event"]["id"]
    days = await db.db.query("SELECT id, date::text AS day FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert len(days) == 3 and len(camp["options"]) == 4
    labels = ["Mon Dec 21", "Tue Dec 22", "Wed Dec 23"]
    for option, day, label in zip(camp["options"][:3], days, labels, strict=True):
        await db.db.query("UPDATE event_options SET label = $1, day_ids = $2 WHERE id = $3", [label, [day["id"]], option["id"]])
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [days[1]["id"]])

    detail = await api.get(f"/v1/host/events/{event_id}", headers=headers)
    assert detail.status_code == 200, detail.text[:300]
    options = detail.json()["options"]
    assert [o["label"] for o in options] == ["Mon Dec 21", "Tue Dec 22", "Wed Dec 23", "All 3 days"]
    assert options[3]["dayIds"] == [d["id"] for d in days]
    by_id = {d["id"]: d["date"] for d in detail.json()["days"]}
    before = await db.db.query("SELECT id, label, day_ids AS days, price_cents AS price FROM event_options WHERE event_id = $1 ORDER BY label", [event_id])

    saved = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(headers),
        json={
            "options": [{"id": o["id"], "label": o["label"], "priceCents": o["priceCents"], "dates": sorted(by_id[i] for i in o["dayIds"])} for o in options]
        },
    )
    assert saved.status_code == 200, saved.text[:300]
    after = await db.db.query("SELECT id, label, day_ids AS days, price_cents AS price FROM event_options WHERE event_id = $1 ORDER BY label", [event_id])
    assert after == before
