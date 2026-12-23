from app.core import db
from app.domains.coaches.service.courts import add_court
from app.domains.schedule.schemas import MoveOffering
from app.domains.schedule.service.offering_write import move_offering_flow
from app.domains.students.service.my_coaches import join_coach
from tests import world


async def _household() -> tuple[dict, dict, str]:
    teacher = await world.coach()
    payer = await world.player()
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    [plrow] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [payer["userId"]])
    await join_coach(payer, prow["code"], plrow["id"])
    return teacher, payer, plrow["id"]


async def _invited_count(offering_id: str) -> int:
    [row] = await db.db.query(
        "SELECT count(*) AS n FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 AND b.status = 'invited'",
        [offering_id],
    )
    return int(row["n"])


async def test_stranded_invitee_is_reinvited_to_fresh_dates(database: db.Db) -> None:
    teacher, _, player_id = await _household()
    assert teacher["providerId"] is not None
    court = await add_court(db.db, teacher["providerId"], {"name": "Center", "address": "1 Main St"})
    made = await world.lesson(
        teacher,
        kind="private",
        title="Lesson",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        courtId=court["id"],
        audience="all",
        startDate=world.in_days(10),
        startTime="13:00",
        forPlayerId=player_id,
    )
    offering_id = made["offering"]["id"]
    assert await _invited_count(offering_id) == 1
    weekly = MoveOffering.model_validate({"repeatWeekdays": [5], "startDate": world.in_days(12), "startTime": "18:30"})
    await move_offering_flow(db.db, teacher["providerId"], offering_id, weekly)
    assert await _invited_count(offering_id) > 1
