from datetime import date

import httpx

from app.core import db
from app.domains.events.service import event_public as public_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service.views import list_options
from tests import world


def _day(iso: str, first_year: int | None = None) -> str:
    parsed = date.fromisoformat(iso)
    base = f"{parsed.strftime('%a')}, {parsed.strftime('%b')} {parsed.day}"
    if first_year is not None and parsed.year != first_year:
        return f"{base}, {parsed.year}"
    return base


async def _no_family(db_: db.Db, actor: object) -> list:
    return []


async def test_public_options_drop_cancelled_days(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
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
    assert len(days) == 3
    assert len(camp["options"]) == 4
    labels = ["Mon Dec 21", "Tue Dec 22", "Wed Dec 23"]
    for option, day, label in zip(camp["options"][:3], days, labels, strict=True):
        await db.db.query("UPDATE event_options SET label = $1, day_ids = $2 WHERE id = $3", [label, [day["id"]], option["id"]])
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [days[1]["id"]])

    event = await events_svc.get_event_row(db.db, event_id)
    assert event is not None
    views = await list_options(db.db, event)
    by_id = {o["id"]: o for o in views}
    assert by_id[camp["options"][0]["id"]]["daysText"] == _day(days[0]["day"])
    assert by_id[camp["options"][0]["id"]]["label"] == "Mon Dec 21"
    whole = by_id[camp["options"][3]["id"]]
    assert whole["label"] == "All 3 days"
    assert whole["publicLine"].startswith("All 2 days")
    assert whole["daysText"] == f"{_day(days[0]['day'])} and {_day(days[2]['day'], date.fromisoformat(days[0]['day']).year)}"
    assert whole["dayIds"] == [day["id"] for day in days]
    gone = _day(days[1]["day"]).split(", ")[1]
    assert "–" not in whole["publicLine"] and gone not in whole["publicLine"]

    page = await public_svc.event_public(db.db, event_id, None, _no_family)  # type: ignore[arg-type]
    shown = [o["label"] for o in page["options"]]
    assert shown == [_day(days[0]["day"]), _day(days[2]["day"]), "All 2 days"]
    assert page["options"][-1]["dayIds"] == [days[0]["id"], days[2]["id"]]
    assert camp["options"][1]["id"] not in {o["id"] for o in page["options"]}
