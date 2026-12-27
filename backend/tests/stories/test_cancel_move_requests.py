from datetime import timedelta

import httpx

from app.core import clock, db
from app.core.ids import new_id
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict[str, str]]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def _paid_class(api: httpx.AsyncClient, kids: int = 2) -> tuple[dict, dict[str, str], dict, str, list[str]]:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=5500, methods=["cash"], audience="juniors", startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    parent = await world.player("Dave Kim")
    juniors = [await world.junior(parent, name, 2015) for name in (["Noah Kim", "Leo Kim", "Ann Kim"][:kids])]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[j["id"] for j in juniors]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(parent)), json={"sessionId": session["id"], "playerIds": [j["id"] for j in juniors], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:300]
    return teacher, coach_headers, parent, session["id"], [j["id"] for j in juniors]


async def _ask(teacher: dict, parent: dict, session_id: str, kind: str, answers: dict[str, str]) -> str:
    [session] = await db.db.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [session_id])
    change_id = new_id("chg")
    await db.db.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by) VALUES ($1, $2, 'coach', $3, $4, $5)",
        [change_id, kind, teacher["userId"], teacher["providerId"], clock.business_now() + timedelta(days=2)],
    )
    await db.db.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ($1, $2, $3, '{time}', $4, $5, $4 + interval '1 hour', $5 + interval '1 hour')",
        [new_id("mdt"), change_id, session_id, session["starts_at"], session["ends_at"]],
    )
    for player_id, choice in answers.items():
        await db.db.query(
            "INSERT INTO move_answers (change_id, player_id, family_user_id, answer, answered_at) VALUES ($1, $2, $3, $4, $5)",
            [change_id, player_id, parent["userId"], choice, clock.business_now()],
        )
    return change_id


async def test_cancel_booking_ends_a_waiting_one_on_one_request(api: httpx.AsyncClient) -> None:
    teacher, _, parent, session_id, kids = await _paid_class(api)
    change_id = await _ask(teacher, parent, session_id, "one_on_one", {})
    [noah] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, kids[0]])
    mine = await on_the_phone(parent)
    quote = (await api.get(f"/v1/bookings/{noah['id']}", headers=mine)).json()["cancelQuote"]
    cancelled = await api.post(
        f"/v1/bookings/{noah['id']}/cancel", headers=keyed(mine), json={"playerIds": [kids[0]], "version": quote["version"], "reasonKey": "sick"}
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    [change] = await db.db.query("SELECT state, end_reason, ended_by_user_id FROM move_changes WHERE id = $1", [change_id])
    assert (change["state"], change["end_reason"], change["ended_by_user_id"]) == ("ended", "cancelled", parent["userId"])
    [date] = await db.db.query("SELECT state FROM move_dates WHERE change_id = $1", [change_id])
    assert date["state"] == "stayed"


async def test_cancel_booking_keeps_a_class_request_open_while_answers_wait(api: httpx.AsyncClient) -> None:
    teacher, _, parent, session_id, kids = await _paid_class(api)
    change_id = await _ask(teacher, parent, session_id, "class", {})
    [noah] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, kids[0]])
    mine = await on_the_phone(parent)
    quote = (await api.get(f"/v1/bookings/{noah['id']}", headers=mine)).json()["cancelQuote"]
    cancelled = await api.post(
        f"/v1/bookings/{noah['id']}/cancel", headers=keyed(mine), json={"playerIds": [kids[0]], "version": quote["version"], "reasonKey": "sick"}
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    [change] = await db.db.query("SELECT state FROM move_changes WHERE id = $1", [change_id])
    [date] = await db.db.query("SELECT state FROM move_dates WHERE change_id = $1", [change_id])
    assert (change["state"], date["state"]) == ("open", "open")


async def test_cancel_moves_the_class_request_when_the_last_answer_is_in(api: httpx.AsyncClient) -> None:
    teacher, _, parent, session_id, kids = await _paid_class(api)
    [before] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    change_id = await _ask(teacher, parent, session_id, "class", {kids[1]: "yes"})
    [noah] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, kids[0]])
    mine = await on_the_phone(parent)
    quote = (await api.get(f"/v1/bookings/{noah['id']}", headers=mine)).json()["cancelQuote"]
    cancelled = await api.post(
        f"/v1/bookings/{noah['id']}/cancel", headers=keyed(mine), json={"playerIds": [kids[0]], "version": quote["version"], "reasonKey": "sick"}
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    [change] = await db.db.query("SELECT state FROM move_changes WHERE id = $1", [change_id])
    [date] = await db.db.query("SELECT state FROM move_dates WHERE change_id = $1", [change_id])
    [after] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert (change["state"], date["state"]) == ("applied", "moved")
    assert after["starts_at"] != before["starts_at"]


async def test_cancel_takes_a_decliner_off_without_ending_the_move(api: httpx.AsyncClient) -> None:
    teacher, _, parent, session_id, kids = await _paid_class(api, kids=3)
    change_id = await _ask(teacher, parent, session_id, "class", {kids[1]: "yes", kids[2]: "no"})
    [ann] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, kids[0]])
    mine = await on_the_phone(parent)
    quote = (await api.get(f"/v1/bookings/{ann['id']}", headers=mine)).json()["cancelQuote"]
    cancelled = await api.post(
        f"/v1/bookings/{ann['id']}/cancel", headers=keyed(mine), json={"playerIds": [kids[0]], "version": quote["version"], "reasonKey": "sick"}
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    [date] = await db.db.query("SELECT state FROM move_dates WHERE change_id = $1", [change_id])
    [cat] = await db.db.query("SELECT status, move_off_change_id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, kids[2]])
    assert date["state"] == "moved"
    assert (cat["status"], cat["move_off_change_id"]) == ("cancelled", change_id)


async def test_cancel_session_ends_every_waiting_request(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, session_id, kids = await _paid_class(api)
    solo = await _ask(teacher, parent, session_id, "one_on_one", {})
    group = await _ask(teacher, parent, session_id, "class", {kids[0]: "yes"})
    cancelled = await api.post(f"/v1/coach/sessions/{session_id}/cancel", headers=keyed(coach_headers), json={"reasonKey": "weather"})
    assert cancelled.status_code == 200, cancelled.text[:300]
    rows = await db.db.query("SELECT id, state, end_reason FROM move_changes WHERE id = ANY($1)", [[solo, group]])
    assert [(r["state"], r["end_reason"]) for r in rows] == [("ended", "cancelled"), ("ended", "cancelled")]
    dates = await db.db.query("SELECT state FROM move_dates WHERE change_id = ANY($1)", [[solo, group]])
    assert [d["state"] for d in dates] == ["cancelled", "cancelled"]
