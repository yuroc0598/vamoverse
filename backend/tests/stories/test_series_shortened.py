import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def test_shorter_series_cancels_only_the_tail(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher,
        kind="group",
        capacity=4,
        priceCents=5000,
        methods=["cash"],
        audience="all",
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
        endDate=world.in_days(9),
    )
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(sessions) >= 4
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    mine = await on_the_phone(parent)
    first = await api.post("/v1/bookings", headers=mine, json={"sessionId": sessions[0]["id"], "playerIds": [junior["id"]], "method": "cash"})
    last = await api.post("/v1/bookings", headers=mine, json={"sessionId": sessions[-1]["id"], "playerIds": [junior["id"]], "method": "cash"})
    assert (first.status_code, last.status_code) == (201, 201), (first.text[:200], last.text[:200])
    coach = await on_the_phone(teacher)
    cut = await api.patch(f"/v1/coach/offerings/{group['offering']['id']}", headers=coach, json={"endDate": world.in_days(4)})
    assert cut.status_code == 200, cut.text[:200]
    kept = (await api.get(f"/v1/bookings/{first.json()['booking']['id']}", headers=mine)).json()["booking"]
    dropped = (await api.get(f"/v1/bookings/{last.json()['booking']['id']}", headers=mine)).json()["booking"]
    assert (kept["status"], dropped["status"]) == ("confirmed", "cancelled")
