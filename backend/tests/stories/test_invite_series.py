import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone


async def _invited_series() -> tuple[dict, dict, str]:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    asked = await request_connection(_db.db, parent, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    [me] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=4000,
        methods=["cash"],
        audience="all",
        forPlayerId=me["id"],
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
        endDate=world.in_days(9),
    )
    invited = await _db.db.query(
        "SELECT id FROM bookings WHERE session_id IN (SELECT id FROM sessions WHERE offering_id = $1) AND status = 'invited' ORDER BY created_at, id",
        [lesson["offering"]["id"]],
    )
    assert len(invited) >= 3
    first = invited[0]
    mine = await on_the_phone(parent)
    sessions = await _db.db.query("SELECT count(*) AS n FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    assert sessions[0]["n"] >= 3
    return teacher, mine, first["id"]


async def test_accept_invite_takes_the_whole_series(api: httpx.AsyncClient) -> None:
    _, mine, booking_id = await _invited_series()
    accepted = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=mine, json={"allInSeries": True, "method": "cash"})
    assert accepted.status_code == 200, accepted.text[:200]
    assert accepted.json()["confirmed"] >= 3


async def test_decline_invite_drops_the_whole_series(api: httpx.AsyncClient) -> None:
    _, mine, booking_id = await _invited_series()
    [row] = await _db.db.query("SELECT booked_by_user_id AS id FROM bookings WHERE id = $1", [booking_id])
    declined = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=mine, json={"allInSeries": True})
    assert declined.status_code == 200, declined.text[:200]
    left = await _db.db.query("SELECT count(*) AS n FROM bookings WHERE booked_by_user_id = $1 AND status = 'invited'", [row["id"]])
    assert left[0]["n"] == 0
