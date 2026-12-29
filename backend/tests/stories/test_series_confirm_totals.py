import httpx

from app.core import db as _db
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def test_confirm_all_totals_invited_series(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    await people.pay_methods(api, coach)
    await people.connect_card(api, teacher)
    made = await world.lesson(
        teacher,
        kind="group",
        title="Clinic",
        capacity=4,
        priceCents=6000,
        methods=["cash", "venmo", "card"],
        startDate=world.in_days(2),
        repeatWeekdays=[world.api_weekday(world.in_days(2)), world.api_weekday(world.in_days(9))],
        endDate=world.in_days(30),
    )
    ids = await people.session_ids(made["offering"]["id"])
    assert len(ids) > 2
    maya = await world.player("Maya Chen")
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": row["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    await people.book(api, maya, ids[0], method="cash")
    first = await api.post(f"/v1/coach/sessions/{ids[1]}/invites", headers=coach, json={"playerId": await people.player_id(maya["userId"])})
    assert first.status_code == 201, first.text[:300]
    second = await api.post(f"/v1/coach/sessions/{ids[2]}/invites", headers=coach, json={"playerId": await people.player_id(maya["userId"])})
    assert second.status_code == 201, second.text[:300]
    detail = await api.get(f"/v1/bookings/{first.json()['bookingId']}", headers=await on_the_phone(maya))
    assert detail.status_code == 200, detail.text[:300]
    confirm = detail.json()["confirmAll"]
    assert confirm["count"] == 2 and confirm["subtotalCents"] == 12000 and confirm["feeCents"] == 0
    assert confirm["totalCents"] == 12000 and confirm["method"] == "cash" and confirm["even"] is True and confirm["unitCents"] == 6000
    assert "2" in confirm["allLabel"]
    fee = processing_fee_cents(6000)
    assert confirm["series"] == [
        {"method": "card", "totalCents": 12000 + 2 * fee, "feeCents": 2 * fee, "unitCents": 6000 + fee, "even": True},
        {"method": "venmo", "totalCents": 12000, "feeCents": 0, "unitCents": 6000, "even": True},
        {"method": "cash", "totalCents": 12000, "feeCents": 0, "unitCents": 6000, "even": True},
    ]
