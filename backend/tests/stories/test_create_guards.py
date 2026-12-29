from app.core import db as _db
from app.core.errors import AppError
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events
from tests import world as _world
from tests.stories import money


async def _fails(teacher: dict, wish: dict) -> str:
    try:
        await host_events.create_event(_db.db, teacher["providerId"], teacher, NewEvent.model_validate(wish))
    except AppError as error:
        assert error.details is not None
        return error.details.get("reason", "")
    raise AssertionError(f"created, want refusal: {wish}")


def _camp(**over: object) -> dict:
    base = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Camp",
        "audience": "adults",
        "capacity": 10,
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["venmo"],
        "schedule": {"startDate": _world.in_days(10), "endDate": _world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        "options": [{"label": "Only", "priceCents": 10000}],
    }
    base.update(over)
    return base


async def test_create_validation_guards(api) -> None:

    teacher = await money.coach(None, name="Coach Alex")
    assert await _fails(teacher, _camp(ageMin=10, ageMax=5)) == "age_invalid"
    assert await _fails(teacher, _camp(options=[{"label": "Only", "priceCents": 10000, "division": {"format": "singles", "gender": "open"}}])) == (
        "option_invalid"
    )
    assert await _fails(teacher, _camp(options=[{"label": "Only", "priceCents": 10000, "earlyPriceCents": 5000}])) == "option_invalid"
    early = {"label": "Only", "priceCents": 10000, "earlyPriceCents": 15000, "earlyUntil": _world.in_days(5)}
    assert await _fails(teacher, _camp(options=[early])) == "option_invalid"
    assert await _fails(teacher, _camp(options=[{"label": "Only", "priceCents": 10000, "capacity": 11}])) == "option_invalid"
    assert await _fails(teacher, _camp(level={"system": "ntrp", "min": 9.0, "max": None, "tiers": None, "requireLinkedRating": False})) == "level_invalid"
    assert await _fails(teacher, _camp(level={"system": None, "min": None, "max": None, "tiers": None, "requireLinkedRating": True})) == "level_invalid"
    bad_schedule = _camp()
    bad_schedule["schedule"] = {"startDate": _world.in_days(11), "endDate": _world.in_days(10), "startTime": "09:00", "endTime": "12:00"}
    assert await _fails(teacher, bad_schedule) == "schedule_invalid"
    bad_time = _camp()
    bad_time["schedule"] = {"startDate": _world.in_days(10), "endDate": _world.in_days(10), "startTime": "12:00", "endTime": "09:00"}
    assert await _fails(teacher, bad_time) == "schedule_invalid"
    bad_dates = _camp()
    bad_dates["options"] = [{"label": "Only", "priceCents": 10000, "dates": [_world.in_days(30)]}]
    assert await _fails(teacher, bad_dates) == "option_invalid"
