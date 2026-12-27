from datetime import datetime
from typing import Any
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.core import db
from app.core.errors import AppError
from app.core.issues import issues_of
from app.core.paging import PageRequest
from app.domains.accounts.types import Actor
from app.domains.events.inputs.event import DayPlanInput, EventInput
from app.domains.events.inputs.hosting import HostInvite
from app.domains.events.schemas import NewEvent
from app.domains.events.service import bracket
from app.domains.events.service import cohosts as cohosts_svc
from app.domains.events.service import day_plan as day_plan_svc
from app.domains.events.service import draws as draws_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service import host_events as host_events_svc
from app.domains.events.service import hosts as hosts_svc
from app.domains.events.service import invitations as invitations_svc
from app.domains.events.service import reminders as reminders_svc
from app.domains.events.service.family import register_family
from app.domains.events.service.signups import records as records_svc
from app.domains.events.signup_schemas import NewRegistration
from tests import world


def _camp_data(**over: Any) -> dict[str, Any]:
    data: dict[str, Any] = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Summer Camp",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": [{"label": "Whole camp", "priceCents": 0}],
    }
    data.update(over)
    return data


def _match_data(**over: Any) -> dict[str, Any]:
    data: dict[str, Any] = {
        "kind": "match",
        "title": "Open Singles",
        "capacity": 64,
        "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": [{"label": "Open", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
    }
    data.update(over)
    return data


async def _self_player(actor: Actor) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [actor["userId"]])
    return row["id"]


async def _create(coach: Actor, data: dict[str, Any]) -> dict[str, Any]:
    assert coach["providerId"] is not None
    return await host_events_svc.create_event(db.db, coach["providerId"], coach, NewEvent.model_validate(data))


async def _register(actor: Actor, event_id: str, option_id: str) -> dict[str, Any]:
    return await register_family(
        db.db, actor, event_id, NewRegistration(player_id=await _self_player(actor), option_id=option_id, photo_consent=True), uuid4().hex, None
    )


def test_day_plan_skills_reject_unknown_values() -> None:
    with pytest.raises(ValidationError):
        DayPlanInput.model_validate({"date": "2027-01-02", "skills": ["return", "SERVE", "return"]})


def test_day_plan_skills_sort_and_dedupe() -> None:
    plan = DayPlanInput.model_validate({"date": "2027-01-02", "skills": ["return", "serve", "return"]})
    assert plan.skills == ["serve", "return"]


def test_event_input_refuses_null_options_pricing_and_day_plan() -> None:
    base = _camp_data()
    for key in ("options", "pricing", "dayPlan"):
        with pytest.raises(ValidationError):
            EventInput.model_validate({**base, key: None})


def test_host_invite_with_bad_email_reports_only_the_field() -> None:
    try:
        HostInvite.model_validate({"eventId": "evt_x", "email": "null"})
        raise AssertionError("should refuse")
    except ValidationError as error:
        assert [issue.path for issue in issues_of(error, {"eventId": "evt_x", "email": "null"})] == [("email",)]


def test_bracket_labels() -> None:
    assert bracket.round_label("single_elimination", 1, 4) == "Round of 16"
    assert bracket.round_label("round_robin", 2, 3) == "Round 2"
    assert bracket.score_label("bye", None, None, None) == "Bye"
    assert bracket.score_label("walkover", "a", None, None) == "W/O"
    assert bracket.score_label("default", "a", None, None) == "Def."
    assert bracket.score_label("default", "a", [{"a": 6, "b": 4}], None) == "6-4 def."
    assert bracket.score_label("retired", "b", [{"a": 6, "b": 4}], None) == "4-6 ret."
    assert (
        bracket.standings(
            ["a", "b"],
            [{"a": "a", "b": "b", "winner": "b", "sets": [{"a": 4, "b": 6}], "matchTiebreak": {"a": 8, "b": 10}}],
        )[0]["key"]
        == "b"
    )


async def test_day_plan_errors(database: db.Db) -> None:
    coach = await world.coach()
    detail = await _create(coach, _camp_data())
    event = await host_events_svc.get_hosted_event(db.db, coach, detail["event"]["id"])
    day_id = event["days"][0]["id"]
    bad_skills = {"eventId": event["event"]["id"], "dayId": day_id, "skills": ["SERVE"], "note": None}
    with pytest.raises(AppError) as exc:
        await day_plan_svc.post_camp_day_plan(database, event["event"], bad_skills)
    assert exc.value.reason == "bad_skills"
    with pytest.raises(AppError) as exc:
        await day_plan_svc.post_camp_day_plan(
            database, event["event"], {"eventId": event["event"]["id"], "dayId": day_id, "skills": ["serve"], "note": "x" * 121}
        )
    assert exc.value.reason == "note_too_long"
    match = await _create(coach, _match_data())
    with pytest.raises(AppError) as exc:
        await day_plan_svc.post_camp_day_plan(database, match["event"], {"eventId": match["event"]["id"], "dayId": day_id, "skills": ["serve"], "note": None})
    assert exc.value.reason == "not_camp"
    with pytest.raises(AppError) as exc:
        await day_plan_svc.post_camp_day_plan(
            database,
            event["event"],
            {"eventId": event["event"]["id"], "dayId": "evd_missing", "skills": ["serve"], "note": None},
        )
    assert exc.value.code == "not_found"


async def test_email_invites_are_gone(database: db.Db) -> None:
    coach = await world.coach()
    detail = await _create(coach, _camp_data())
    with pytest.raises(AppError) as exc:
        await hosts_svc.invite_host(database, detail["event"], coach["userId"], email="friend@example.com")
    assert exc.value.reason == "email_invites_removed"


async def test_draw_needs_two_entries(database: db.Db) -> None:
    coach = await world.coach()
    detail = await _create(coach, _match_data())
    division = await draws_svc.require_division(database, detail["options"][0]["id"])
    with pytest.raises(AppError) as exc:
        await draws_svc.generate_draw(database, division, "single_elimination", "rating")
    assert exc.value.reason == "too_few_entries"
    with pytest.raises(AppError) as exc:
        await draws_svc.set_seeds(database, division, ["a", "b"])
    assert exc.value.reason == "no_draw"
    with pytest.raises(AppError) as exc:
        await draws_svc.publish_draw(database, division)
    assert exc.value.reason == "no_draw"


async def test_bye_cannot_be_cleared(database: db.Db) -> None:
    with pytest.raises(AppError) as exc:
        await draws_svc.clear_result(database, {"outcome": "bye"})
    assert exc.value.reason == "not_allowed"


async def test_host_invite_flow(database: db.Db) -> None:
    _ = database
    coach = await world.coach()
    detail = await _create(coach, _camp_data())
    event_id = detail["event"]["id"]
    friend = await world.coach("Casey Lee")
    invited = await cohosts_svc.invite_host(db.db, coach, event_id, None, None, friend["userId"])
    assert invited["status"] == "invited"
    hosting = await host_events_svc.list_hosted_events(db.db, friend, "upcoming", None, PageRequest(limit=100, scope="test", place=None))
    assert any(card["id"] == event_id for card in hosting["invites"])
    accepted = await cohosts_svc.answer_host_invite(db.db, friend, event_id, True)
    assert accepted is not None and accepted["myRole"] == "cohost"
    with pytest.raises(AppError) as exc:
        await cohosts_svc.answer_host_invite(db.db, friend, event_id, True)
    assert exc.value.code == "not_found"
    hosts = (await host_events_svc.get_hosted_event(db.db, coach, event_id))["hosts"]
    host_id = next(host["hostId"] for host in hosts if host["userId"] == friend["userId"])
    await cohosts_svc.remove_host(db.db, coach, event_id, host_id)
    with pytest.raises(AppError) as exc:
        await host_events_svc.leave_event(db.db, coach, event_id)
    assert exc.value.reason == "creator_only"


async def test_attendance_csv_and_access(database: db.Db) -> None:
    coach = await world.coach()
    detail = await _create(coach, _camp_data())
    event_id = detail["event"]["id"]
    event = await events_svc.require_event_row(database, event_id)
    await host_events_svc.publish_event(db.db, coach, event_id)
    player = await world.player("Solo Player")
    echoed = await _register(player, event_id, detail["options"][0]["id"])
    assert echoed["registration"]["status"] == "confirmed"
    day_id = detail["days"][0]["id"]
    marked = await records_svc.mark_attendance(database, event, echoed["registration"]["id"], day_id, "present", coach["userId"])
    assert marked["status"] == "present"
    day = await records_svc.attendance_for(database, event, day_id)
    assert [row["registrationId"] for row in day["rows"]] == [echoed["registration"]["id"]]
    sheet = await records_svc.registrations_csv(database, event)
    assert sheet["filename"].endswith("-signups.csv") and "Present" in sheet["csv"]
    assert await records_svc.registration_access(database, player, echoed["registration"]["id"], None) == "owner"
    assert await records_svc.registration_access(database, coach, echoed["registration"]["id"], None) == "host"
    mine = await records_svc.my_registrations(database, player, "upcoming")
    assert [row["id"] for row in mine] == [echoed["registration"]["id"]]
    cleared = await records_svc.mark_attendance(database, event, echoed["registration"]["id"], day_id, None, coach["userId"])
    assert cleared["status"] is None


async def test_event_starting_reminders_go_out(database: db.Db) -> None:
    coach = await world.coach()
    detail = await _create(coach, _camp_data())
    event_id = detail["event"]["id"]
    await host_events_svc.publish_event(db.db, coach, event_id)
    player = await world.player("Early Bird")
    echoed = await _register(player, event_id, detail["options"][0]["id"])
    [first] = await db.db.query("SELECT min(starts_at) AS at FROM event_days WHERE event_id = $1", [event_id])
    await db.db.query(
        "UPDATE event_days SET starts_at = starts_at + ((now() + interval '1 hour') - $2::timestamptz),"
        " ends_at = ends_at + ((now() + interval '1 hour') - $2::timestamptz) WHERE event_id = $1",
        [event_id, first["at"]],
    )
    assert await reminders_svc.enqueue_event_starting_reminders(database) == 1
    [note] = await db.db.query("SELECT kind, link FROM notifications WHERE user_id = $1 AND kind = 'event.starting'", [player["userId"]])
    assert note["link"] == f"/r/{echoed['registration']['id']}?t={note['link'].split('t=')[1]}"


async def test_invite_remind_then_cancel(database: db.Db) -> None:
    coach = await world.coach()
    detail = await _create(coach, _camp_data())
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    player = await world.player("Invited Kid")
    player_id = await _self_player(player)
    [reg_id] = [
        row["id"]
        for row in await db.db.query(
            "INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id,"
            " status, price_cents, payment_status, photo_consent)"
            " VALUES ('reg_testinvite1', $1, $2, $3, $4, 'Invited Kid', $5, 'invited', 0, 'none', true) RETURNING id",
            [event_id, option_id, coach["providerId"], player_id, player["userId"]],
        )
    ]
    reminded = await invitations_svc.remind_invite(database, coach, reg_id)
    assert reminded == {"message": "Reminder sent to Invited."}
    cancelled = await invitations_svc.cancel_invite(database, coach, registration_id=reg_id)
    assert cancelled == {"message": "Invite cancelled."}
    [row] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert row["status"] == "withdrawn"


async def test_round_robin_draw_end_to_end(database: db.Db) -> None:
    coach = await world.coach()
    detail = await _create(coach, _match_data())
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    await host_events_svc.publish_event(db.db, coach, event_id)
    players = [await world.player(f"Player {name}") for name in ("One", "Two", "Three")]
    for player in players:
        echoed = await _register(player, event_id, option_id)
        assert echoed["registration"]["status"] == "confirmed"
    division = await draws_svc.require_division(database, option_id)
    await draws_svc.generate_draw(database, division, "round_robin", "rating")
    view = await draws_svc.draw_view(database, division, {"isHost": True, "ownRegistrationIds": [], "canRunDraw": True, "canScore": True})
    assert view["status"] == "draft"
    assert len(view["entries"]) == 3 and all(row["played"] == 0 for row in view["standings"])
    first = view["rounds"][0]["matches"][0]
    await draws_svc.record_result(
        database, first, coach["userId"], outcome="completed", winner="a", sets=[{"a": 6, "b": 4, "tiebreak": None}], match_tiebreak=None
    )
    returned = await draws_svc.draw_view(database, division, {"isHost": True, "ownRegistrationIds": [], "canRunDraw": True, "canScore": True})
    played = next(match for part in returned["rounds"] for match in part["matches"] if match["id"] == first["id"])
    assert played["scoreLabel"] == "6-4"
    assert played["status"] == "completed"
    table = [row for row in returned["standings"] if row["wins"] == 1]
    assert len(table) == 1 and table[0]["entry"]["key"] == played["a"]["key"]
    await draws_svc.publish_draw(database, division)
    published = await draws_svc.draw_view(database, division, {"isHost": True, "ownRegistrationIds": [], "canRunDraw": True, "canScore": True})
    assert published["status"] == "published"
    await draws_svc.schedule_match(
        database, await draws_svc.require_match(database, first["id"]), division, datetime.fromisoformat("2027-06-01T10:00:00+00:00"), "Court 1"
    )
    scheduled = await draws_svc.require_match(database, first["id"])
    assert scheduled["court"] == "Court 1" and scheduled["status"] == "completed"
    with pytest.raises(AppError) as exc:
        await draws_svc.record_result(
            database, first, coach["userId"], outcome="completed", winner="b", sets=[{"a": 6, "b": 4, "tiebreak": None}], match_tiebreak=None
        )
    assert exc.value.reason == "score_invalid"
