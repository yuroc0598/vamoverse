import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def test_requested_booking_alerts_coach_before_approve(api: httpx.AsyncClient) -> None:
    teacher, _ = await help.coach()

    await _db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    session = await help.series(
        teacher, kind="hitting", title="Winter hitting", capacity=4, priceCents=6000, methods=["cash"], startDate=world.in_days(9), levelTiers=["advanced"]
    )
    kai, _ = await help.player("Kai Ito")
    placed = await help.book(api, kai, session, method="cash")
    assert placed["booking"]["status"] == "requested"
    day = world.in_days(9)
    coach_days = await api.get("/v1/coach/calendar/days", headers=headers, params={"from": day, "to": day})
    assert coach_days.status_code == 200, coach_days.text[:200]
    assert [[i["who"], i["alerts"]] for d in coach_days.json()["days"] for i in d["items"]] == [["No one booked yet", ["1 asking to join"]]]
    mine = await api.get("/v1/calendar", headers=await on_the_phone(kai), params={"from": day, "to": day})
    assert mine.status_code == 200, mine.text[:200]
    assert len(mine.json()["items"]) == 1
    approved = await api.post(f"/v1/coach/bookings/{placed['booking']['id']}/approve", headers=headers, json={})
    assert approved.status_code == 200, approved.text[:200]
    assert approved.json()["confirmedLine"] == f"Kai is in · {approved.json()['whenText']}"
    assert ", " not in approved.json()["confirmedLine"].split("·")[1].strip().split(" ", 2)[0]
    coach_days = await api.get("/v1/coach/calendar/days", headers=headers, params={"from": day, "to": day})
    assert coach_days.status_code == 200, coach_days.text[:200]
    assert [[i["who"], i["alerts"]] for d in coach_days.json()["days"] for i in d["items"]] == [["Kai Ito", []]]
    before = await api.get("/v1/coach/calendar/days", headers=headers, params={"from": world.in_days(6), "to": world.in_days(8)})
    assert before.status_code == 200, before.text[:200]
    assert [i for d in before.json()["days"] for i in d["items"]] == []
