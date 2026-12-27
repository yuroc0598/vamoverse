import asyncio
import re
from datetime import date, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from app.core.db import tx
from app.domains.bookings.service.cancelling import cancel_booking, cancel_session
from app.domains.bookings.service.move_cancel import end_open_requests
from app.domains.bookings.service.move_cards import get_move_cards
from app.domains.chat.service.threads import direct_thread, offering_thread
from app.domains.settlement.service.settlement import run_effects
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import business_at, keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict, dict[str, str]]:
    teacher = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={"answer": "ok"})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher, headers


async def _family(api: httpx.AsyncClient, name: str = "Dave Kim") -> tuple[dict, dict[str, str], str, str]:
    parent = await world.player(name)
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2017)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return parent, await on_the_phone(parent), first["id"], second["id"]


async def _session_ids(offering_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    return [row["id"] for row in rows]


async def _pay(api: httpx.AsyncClient, mine: dict[str, str], booking_id: str) -> None:
    checkout = await api.post(f"/v1/bookings/{booking_id}/checkout", headers=keyed(mine), json={"answer": "ok"})
    assert checkout.status_code == 200, checkout.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:300]


async def _paid_class(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], dict, dict[str, str], str, str, str, str]:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=5500, methods=["card"], audience="juniors", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    parent, mine, noah_id, leo_id = await _family(api)
    made = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session_id, "playerIds": [noah_id, leo_id], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    await _pay(api, mine, made.json()["booking"]["id"])
    return teacher, coach_headers, parent, mine, session_id, noah_id, leo_id, lesson["offering"]["id"]


async def _preview(api: httpx.AsyncClient, coach_headers: dict[str, str], session_id: str, start_time: str = "19:00") -> dict:
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "startTime": start_time}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    return glimpse.json()


async def _ask(api: httpx.AsyncClient, coach_headers: dict[str, str], session_id: str, preview: dict, **extra: object) -> httpx.Response:
    return await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "19:00"}, "version": preview["version"], "reasonKey": "court_availability", **extra},
    )


async def test_271_family_answers_for_each_child(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    [before] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    preview = await _preview(api, coach_headers, session_id)
    assert (preview["kind"], preview["reasonNeeded"], preview["refusal"]) == ("class", True, None)
    assert preview["booked"]["families"] == 1 and preview["booked"]["players"] == 2
    assert preview["booked"]["names"] == ["Dave"]
    asked = await _ask(api, coach_headers, session_id, preview)
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    assert seen["kind"] == "class"
    assert seen["counts"] == {"accepted": 0, "declined": 0, "pending": 2, "total": 2}
    assert [b["back"]["totalCents"] for b in seen["dates"][0]["bookings"]] == [5680, 5680]
    assert seen["dates"][0]["bookings"][0]["back"]["lines"] == [{"way": "card", "method": None, "priceCents": 5500, "cardFeeCents": 180, "lessons": 0}]
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "no"}, {"playerId": leo_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    card = answered.json()["card"]
    assert (card["state"], card["appliedBy"]) == ("applied", "answers")
    assert card["counts"] == {"accepted": 1, "declined": 1, "pending": 0, "total": 2}
    assert card["dates"][0]["state"] == "moved"
    assert answered.json()["movedDates"][0]["sessionId"] == session_id
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    [noah] = await db.db.query(
        "SELECT status, move_off_change_id, move_declined_at, moved_from FROM bookings WHERE session_id = $1 AND player_id = $2",
        [session_id, noah_id],
    )
    assert noah["status"] == "cancelled" and noah["move_off_change_id"] == change_id
    assert noah["move_declined_at"] is not None and noah["moved_from"] is not None
    [leo] = await db.db.query("SELECT status, moved_by_coach FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    assert (leo["status"], leo["moved_by_coach"]) == ("confirmed", False)
    [back] = await db.db.query("SELECT back_total_cents FROM move_answers WHERE change_id = $1 AND player_id = $2", [change_id, noah_id])
    assert back["back_total_cents"] == 5680
    ended = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    off = next(b for b in ended["dates"][0]["bookings"] if b["playerId"] == noah_id)
    assert (off["state"], off["back"]["totalCents"]) == ("off", 5680)
    assert session["starts_at"] != before["starts_at"]


async def test_players_changed_when_coach_removes_a_child(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    [before] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    [noah_booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, noah_id])
    removed = await api.post(f"/v1/bookings/{noah_booking['id']}/cancel", headers=keyed(coach_headers), json={})
    assert removed.status_code == 200, removed.text[:300]
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "no"}, {"playerId": leo_id, "choice": "yes"}]},
    )
    assert refusal(answered) == (409, "conflict", "players_changed")
    assert [p["playerId"] for p in answered.json()["error"]["details"]["card"]["players"]] == [leo_id]
    rows = await db.db.query("SELECT answer FROM move_answers WHERE change_id = $1", [change_id])
    assert [row["answer"] for row in rows] == ["pending", "pending"]
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert session["starts_at"] == before["starts_at"]


async def test_two_families_answering_together_both_count_and_move_once(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=5500, methods=["card"], audience="juniors", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    _, first_mine, first_id, _ = await _family(api, "Ann May")
    [second_parent] = [await world.player("Bob Ray")]
    second = await world.junior(second_parent, "Zoe Ray", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [second["id"]])
    second_mine = await on_the_phone(second_parent)
    for headers, player_id in ((first_mine, first_id), (second_mine, second["id"])):
        made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player_id], "method": "card"})
        assert made.status_code == 201, made.text[:300]
        await _pay(api, headers, made.json()["booking"]["id"])
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    first_seen = (await api.get(f"/v1/move-requests/{change_id}", headers=first_mine)).json()
    second_seen = (await api.get(f"/v1/move-requests/{change_id}", headers=second_mine)).json()
    first, second = await asyncio.gather(
        api.post(
            f"/v1/move-requests/{change_id}/answers",
            headers=keyed(first_mine),
            json={"version": first_seen["version"], "answers": [{"playerId": first_id, "choice": "yes"}]},
        ),
        api.post(
            f"/v1/move-requests/{change_id}/answers",
            headers=keyed(second_mine),
            json={"version": second_seen["version"], "answers": [{"playerId": second["id"], "choice": "yes"}]},
        ),
    )
    assert first.status_code == 200 and second.status_code == 200, (first.text[:300], second.text[:300])
    assert sorted(r.json()["card"]["state"] for r in (first, second)) == ["applied", "open"]
    assert sum(len(r.json()["movedDates"]) for r in (first, second)) == 1
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    first_again = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(first_mine),
        json={"version": first_seen["version"], "answers": [{"playerId": first_id, "choice": "yes"}]},
    )
    assert refusal(first_again) == (409, "conflict", "request_ended")
    [again] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert again["starts_at"] == session["starts_at"]


async def test_same_answers_sent_twice_act_once(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    body = {"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "no"}, {"playerId": leo_id, "choice": "yes"}]}
    key = uuid4().hex
    first = await api.post(f"/v1/move-requests/{change_id}/answers", headers={**mine, "Idempotency-Key": key}, json=body)
    assert first.status_code == 200, first.text[:300]
    second = await api.post(f"/v1/move-requests/{change_id}/answers", headers={**mine, "Idempotency-Key": key}, json=body)
    assert second.status_code == 200 and second.headers.get("Idempotency-Replayed") == "true"
    assert second.json() == first.json()
    rows = await db.db.query("SELECT answer FROM move_answers WHERE change_id = $1", [change_id])
    assert sorted(row["answer"] for row in rows) == ["no", "yes"]


async def test_answers_save_together_or_not_at_all(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": leo_id, "choice": "yes"}, {"playerId": "ply_missing", "choice": "no"}]},
    )
    assert answered.status_code == 409
    rows = await db.db.query("SELECT player_id, answer FROM move_answers WHERE change_id = $1 ORDER BY player_id", [change_id])
    assert [row["answer"] for row in rows] == ["pending", "pending"]
    assert {row["player_id"] for row in rows} == {noah_id, leo_id}


async def test_after_the_deadline_old_buttons_change_nothing(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    business_at((session["starts_at"] + timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": leo_id, "choice": "yes"}, {"playerId": noah_id, "choice": "yes"}]},
    )
    assert refusal(answered) == (409, "conflict", "request_ended")
    assert answered.json()["error"]["details"]["card"]["endReason"] == "expired"
    [booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    old = await api.post(f"/v1/bookings/{booking['id']}/accept-change", headers=keyed(mine))
    assert old.status_code == 409
    [change] = await db.db.query("SELECT state FROM move_changes WHERE id = $1", [change_id])
    assert change["state"] == "ended"
    [same] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert same["starts_at"] == session["starts_at"]
    rows = await db.db.query("SELECT answer FROM move_answers WHERE change_id = $1", [change_id])
    assert [row["answer"] for row in rows] == ["pending", "pending"]


async def test_old_accept_and_decline_answer_the_newest_request(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    [noah_booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, noah_id])
    [leo_booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    accept = await api.post(f"/v1/bookings/{leo_booking['id']}/accept-change", headers=keyed(mine))
    assert accept.status_code == 200, accept.text[:300]
    decline = await api.post(f"/v1/bookings/{noah_booking['id']}/decline-change", headers=keyed(mine))
    assert decline.status_code == 200, decline.text[:400]
    card = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    assert (card["state"], card["counts"]) == ("applied", {"accepted": 1, "declined": 1, "pending": 0, "total": 2})
    [noah] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [noah_booking["id"]])
    assert noah["status"] == "cancelled"


async def test_preview_refuses_and_asks_about_clashes(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=5500, methods=["card"], audience="juniors", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    past = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "startTime": "18:00"}})
    assert past.status_code == 400
    midnight = await api.post(
        "/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "startTime": "23:30", "durationMinutes": 60}}
    )
    assert midnight.status_code == 200
    assert midnight.json()["refusal"]["reason"] == "ends_after_midnight"
    other = await world.lesson(teacher, kind="group", capacity=6, priceCents=4000, methods=["card"], audience="juniors", startTime="19:00")
    assert other["offering"]["id"]
    glimpse = await _preview(api, coach_headers, session_id)
    assert len(glimpse["clashes"]) == 1
    blocked = await _ask(api, coach_headers, session_id, glimpse)
    assert refusal(blocked) == (409, "conflict", "clash")
    allowed = await _ask(api, coach_headers, session_id, glimpse, allowOverlap=True)
    assert allowed.status_code in (200, 201), allowed.text[:300]


async def test_ask_without_bookings_moves_at_once(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=5500, methods=["card"], audience="juniors", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    [before] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    preview = await _preview(api, coach_headers, session_id)
    assert preview["reasonNeeded"] is False
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "19:00"}, "version": preview["version"]},
    )
    assert asked.status_code == 200, asked.text[:300]
    assert asked.json()["card"] is None
    assert asked.json()["movedDates"][0]["sessionId"] == session_id
    [after] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert after["starts_at"] != before["starts_at"]


async def test_ask_needs_a_reason_and_one_on_one_needs_a_choice(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    missing = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "19:00"}, "version": preview["version"]},
    )
    assert missing.status_code == 422
    assert missing.json()["error"]["details"]["reason"] == "reason_required"
    wrong = await _ask(api, coach_headers, session_id, preview, ifDeclined="keep")
    assert wrong.status_code == 422


async def test_one_on_one_decline_keeps_or_cancels(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    first = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"], audience="all", startTime="18:00")
    second = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"], audience="all", startTime="20:00")
    maya = await world.player("Maya Chen")
    headers = await on_the_phone(maya)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    for lesson in (first, second):
        session_id = (await _session_ids(lesson["offering"]["id"]))[0]
        made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player["id"]], "method": "card"})
        assert made.status_code == 201, made.text[:300]
        await _pay(api, headers, made.json()["booking"]["id"])
    keep_id = (await _session_ids(first["offering"]["id"]))[0]
    keep_preview = await _preview(api, coach_headers, keep_id)
    assert keep_preview["kind"] == "one_on_one"
    keep = await _ask(api, coach_headers, keep_id, keep_preview, ifDeclined="keep")
    assert keep.status_code == 201, keep.text[:300]
    keep_change = keep.json()["card"]["changeId"]
    keep_card = (await api.get(f"/v1/move-requests/{keep_change}", headers=headers)).json()
    kept = await api.post(
        f"/v1/move-requests/{keep_change}/answers",
        headers=keyed(headers),
        json={"version": keep_card["version"], "answers": [{"playerId": player["id"], "choice": "no"}]},
    )
    assert kept.status_code == 200, kept.text[:300]
    assert (kept.json()["card"]["state"], kept.json()["card"]["endReason"]) == ("ended", "declined")
    [booking] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1", [keep_id])
    assert booking["status"] == "confirmed"
    drop_id = (await _session_ids(second["offering"]["id"]))[0]
    drop_preview = await _preview(api, coach_headers, drop_id)
    drop = await _ask(api, coach_headers, drop_id, drop_preview, ifDeclined="cancel")
    drop_change = drop.json()["card"]["changeId"]
    drop_card = (await api.get(f"/v1/move-requests/{drop_change}", headers=headers)).json()
    cancelled = await api.post(
        f"/v1/move-requests/{drop_change}/answers",
        headers=keyed(headers),
        json={"version": drop_card["version"], "answers": [{"playerId": player["id"], "choice": "no"}]},
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    [gone] = await db.db.query("SELECT status, moved_by_coach FROM bookings WHERE session_id = $1", [drop_id])
    assert (gone["status"], gone["moved_by_coach"]) == ("cancelled", False)
    back = next(b for b in cancelled.json()["card"]["dates"][0]["bookings"] if b["playerId"] == player["id"])["back"]
    assert back["totalCents"] == 9300


async def test_chat_loader_reads_cards_in_one_call(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, _, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    cards = await get_move_cards(db.db, [change_id, "chg_missing"], parent["userId"])
    assert set(cards) == {change_id}
    assert {p["playerId"] for p in cards[change_id]["players"]} == {noah_id, leo_id}
    coach_cards = await get_move_cards(db.db, [change_id], teacher["userId"])
    assert [p["family"] for p in coach_cards[change_id]["players"]] != [None, None]


async def _cash_class(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, str, str]:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=5500, methods=["cash"], audience="juniors", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    _, mine, noah_id, leo_id = await _family(api)
    made = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session_id, "playerIds": [noah_id, leo_id], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    return coach_headers, mine, session_id, noah_id, leo_id


async def test_cancelling_the_last_pending_player_moves_the_class(api: httpx.AsyncClient) -> None:
    coach_headers, mine, session_id, noah_id, leo_id = await _cash_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    yes = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": leo_id, "choice": "yes"}]},
    )
    assert yes.json()["card"]["state"] == "open"
    [booking] = await db.db.query('SELECT id, session_id AS "sessionId" FROM bookings WHERE session_id = $1 AND player_id = $2', [session_id, noah_id])
    async with tx() as t:
        await cancel_booking(t, booking["id"], by_provider=False)
        effects = await end_open_requests(t, booking=booking)
    await run_effects(db.db, effects)
    card = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    assert (card["state"], card["dates"][0]["state"]) == ("applied", "moved")


async def test_everyone_says_no_and_the_class_stays(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    [before] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "no"}, {"playerId": leo_id, "choice": "no"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    card = answered.json()["card"]
    assert (card["state"], card["endReason"]) == ("ended", "declined")
    assert card["dates"][0]["state"] == "stayed"
    assert answered.json()["movedDates"] == []
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert session["starts_at"] == before["starts_at"]
    rows = await db.db.query("SELECT status FROM bookings WHERE session_id = $1", [session_id])
    assert [row["status"] for row in rows] == ["confirmed", "confirmed"]


async def test_supersede_then_old_screen_answers_change_nothing(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    first_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{first_id}", headers=mine)).json()
    second_preview = await _preview(api, coach_headers, session_id)
    retried = await _ask(api, coach_headers, session_id, second_preview, supersedes=first_id)
    assert retried.status_code == 201, retried.text[:300]
    second_id = retried.json()["card"]["changeId"]
    stale = await api.post(
        f"/v1/move-requests/{first_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "yes"}, {"playerId": leo_id, "choice": "yes"}]},
    )
    assert refusal(stale) == (409, "conflict", "request_ended")
    rows = await db.db.query("SELECT answer FROM move_answers WHERE change_id = $1", [first_id])
    assert [row["answer"] for row in rows] == ["pending", "pending"]
    fresh = (await api.get(f"/v1/move-requests/{second_id}", headers=mine)).json()
    assert fresh["state"] == "open"
    answered = await api.post(
        f"/v1/move-requests/{second_id}/answers",
        headers=keyed(mine),
        json={"version": fresh["version"], "answers": [{"playerId": noah_id, "choice": "yes"}, {"playerId": leo_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    assert answered.json()["card"]["state"] == "applied"


async def test_someone_who_books_late_still_gates_the_move(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    [before] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    late_parent = await world.player("Cleo Sun")
    late = await world.junior(late_parent, "Max Sun", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [late["id"]])
    late_mine = await on_the_phone(late_parent)
    made = await api.post("/v1/bookings", headers=keyed(late_mine), json={"sessionId": session_id, "playerIds": [late["id"]], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    await _pay(api, late_mine, made.json()["booking"]["id"])
    fresh = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    assert fresh["counts"] == {"accepted": 0, "declined": 0, "pending": 3, "total": 3}
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": fresh["version"], "answers": [{"playerId": noah_id, "choice": "yes"}, {"playerId": leo_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    assert answered.json()["card"]["state"] == "open"
    [waiting] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert waiting["starts_at"] == before["starts_at"]
    late_seen = (await api.get(f"/v1/move-requests/{change_id}", headers=late_mine)).json()
    last = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(late_mine),
        json={"version": late_seen["version"], "answers": [{"playerId": late["id"], "choice": "yes"}]},
    )
    assert last.status_code == 200, last.text[:400]
    assert last.json()["card"]["state"] == "applied"
    assert len(last.json()["movedDates"]) == 1


async def _scheduled_charge(booking_id: str, provider_id: str, payer_id: str, charge_at: object) -> str:
    pid = f"pay_{uuid4().hex}"
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key, charge_at)"
        " VALUES ($1, $2, $3, 'booking', $4, 5500, 'off_session', 'pending', 'dev', $1, $5)",
        [pid, provider_id, payer_id, booking_id, charge_at],
    )
    return pid


async def test_charge_moves_to_the_new_cutoff_and_never_fires_twice(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    [leo_booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    pid = await _scheduled_charge(leo_booking["id"], teacher["providerId"], parent["userId"], session["starts_at"] - timedelta(hours=24))
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    leo_view = next(b for b in seen["dates"][0]["bookings"] if b["playerId"] == leo_id)
    assert (leo_view["ifMoves"]["chargedAtOnce"], leo_view["ifMoves"]["chargeAt"] is not None) == (False, True)
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "yes"}, {"playerId": leo_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    [moved] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    [pay] = await db.db.query("SELECT charge_at, status FROM payments WHERE id = $1", [pid])
    assert (pay["status"], pay["charge_at"]) == ("pending", moved["starts_at"] - timedelta(hours=24))
    rows = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [leo_booking["id"]])
    assert len(rows) == 1


async def test_passed_cutoff_makes_the_charge_due_now(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    [leo_booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    pid = await _scheduled_charge(leo_booking["id"], teacher["providerId"], parent["userId"], session["starts_at"] - timedelta(hours=24))
    frozen = session["starts_at"] - timedelta(hours=22)
    business_at(frozen.strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    leo_view = next(b for b in seen["dates"][0]["bookings"] if b["playerId"] == leo_id)
    assert (leo_view["ifMoves"]["chargedAtOnce"], leo_view["ifMoves"]["chargeAt"]) == (True, None)
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "yes"}, {"playerId": leo_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    [pay] = await db.db.query("SELECT charge_at, status FROM payments WHERE id = $1", [pid])
    assert (pay["status"], pay["charge_at"]) == ("pending", frozen)
    rows = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [leo_booking["id"]])
    assert len(rows) == 1


async def test_cancelling_a_booking_ends_its_one_on_one_request(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"], audience="all", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    maya = await world.player("Maya Chen")
    headers = await on_the_phone(maya)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview, ifDeclined="keep")).json()["card"]["changeId"]
    [booking] = await db.db.query("SELECT * FROM bookings WHERE id = $1", [made.json()["booking"]["id"]])
    async with tx() as t:
        await cancel_booking(t, booking["id"], by_provider=False)
        await end_open_requests(t, booking=dict(booking), ended_by_user_id=maya["userId"])
    card = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    assert (card["state"], card["endReason"], card["dates"][0]["state"]) == ("ended", "cancelled", "stayed")


async def test_cancelling_a_session_ends_its_requests(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=5500, methods=["cash"], audience="juniors", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    _, mine, noah_id, _ = await _family(api)
    made = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session_id, "playerIds": [noah_id], "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    preview = await _preview(api, coach_headers, session_id)
    asked = await _ask(api, coach_headers, session_id, preview)
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["card"]["changeId"]
    assert teacher["providerId"] is not None
    async with tx() as t:
        await cancel_session(t, teacher["providerId"], session_id, None)
        await end_open_requests(t, session_id=session_id, ended_by_user_id=teacher["userId"])
    card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    assert (card["state"], card["endReason"], card["dates"][0]["state"]) == ("ended", "cancelled", "cancelled")


async def test_rebooked_session_hides_the_cancelled_request(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, headers, session_id, player_id, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "cancel"},
    )
    change_id = asked.json()["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    no = await api.post(f"/v1/coach/move-requests/{change_id}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "no"})
    assert no.status_code == 200, no.text[:400]
    old = (await api.get(f"/v1/bookings/{booking_id}", headers=headers)).json()
    assert old["moveRequest"] is not None and old["moveRequest"]["changeId"] == change_id
    again = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player_id], "method": "card"})
    assert again.status_code == 201, again.text[:300]
    new_id = again.json()["booking"]["id"]
    fresh = (await api.get(f"/v1/bookings/{new_id}", headers=headers)).json()
    assert fresh["moveRequest"] is None


async def test_booking_detail_carries_the_open_request(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    [made] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, noah_id])
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    detail = (await api.get(f"/v1/bookings/{made['id']}", headers=mine)).json()
    assert detail["moveRequest"]["changeId"] == change_id
    assert detail["moveRequest"]["kind"] == "class"
    assert {p["playerId"] for p in detail["moveRequest"]["players"]} == {noah_id, leo_id}
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "no"}, {"playerId": leo_id, "choice": "no"}]},
    )
    assert answered.status_code == 200, answered.text[:300]
    ended = (await api.get(f"/v1/bookings/{made['id']}", headers=mine)).json()
    assert (ended["moveRequest"]["state"], ended["moveRequest"]["allowed"]) == ("ended", [])


async def test_coach_session_page_carries_the_open_request(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    page = (await api.get(f"/v1/coach/sessions/{session_id}", headers=coach_headers)).json()
    assert page["moveRequest"]["changeId"] == change_id
    assert {p["playerId"] for p in page["moveRequest"]["players"]} == {noah_id, leo_id}


async def test_booking_while_asked_carries_the_request(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    late_parent = await world.player("Cleo Sun")
    late = await world.junior(late_parent, "Max Sun", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [late["id"]])
    late_mine = await on_the_phone(late_parent)
    made = await api.post("/v1/bookings", headers=keyed(late_mine), json={"sessionId": session_id, "playerIds": [late["id"]], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    assert made.json()["pendingMoveAsk"] == {"changeId": change_id}


async def _calendar(api: httpx.AsyncClient, headers: dict[str, str], day: str) -> list[dict]:
    page = await api.get(f"/v1/calendar?from={day}&to={day}&timezone=America%2FLos_Angeles", headers=headers)
    assert page.status_code == 200, page.text[:300]
    return page.json()["items"]


async def test_calendar_shows_current_and_new_entries(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _, _, _ = await _paid_class(api)
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    day = session["starts_at"].astimezone(ZoneInfo("America/Los_Angeles")).strftime("%Y-%m-%d")
    items = await _calendar(api, mine, day)
    moved = [i for i in items if i.get("pendingMove")]
    assert sorted(i["pendingMove"]["which"] for i in moved) == ["current", "current", "new", "new"]
    assert {i["pendingMove"]["changeId"] for i in moved} == {change_id}
    assert moved[0]["pendingMove"]["changes"] == ["time"]
    assert moved[0]["pendingMove"]["waitingFor"] is not None
    assert moved[0]["pendingMove"]["yourTurn"] is True
    assert moved[0]["pendingMove"]["counts"] == {"accepted": 0, "declined": 0, "pending": 2, "total": 2}
    new = next(i for i in moved if i["pendingMove"]["which"] == "new")
    assert (new["startsAt"], new["endsAt"]) == (new["pendingMove"]["newStartsAt"], new["pendingMove"]["newEndsAt"])


async def test_calendar_place_change_keeps_one_entry(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _, _, _ = await _paid_class(api)
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code in (200, 201), court.text[:300]
    glimpse = await api.post(
        "/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "place": {"courtId": court.json()["id"]}}}
    )
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={
            "wish": {"sessionId": session_id, "place": {"courtId": court.json()["id"]}},
            "version": glimpse.json()["version"],
            "reasonKey": "court_availability",
        },
    )
    assert asked.status_code == 201, asked.text[:400]
    day = session["starts_at"].astimezone(ZoneInfo("America/Los_Angeles")).strftime("%Y-%m-%d")
    moved = [i for i in await _calendar(api, mine, day) if i.get("pendingMove")]
    assert len(moved) == 2
    assert {(i["pendingMove"]["which"], tuple(i["pendingMove"]["changes"])) for i in moved} == {("current", ("place",))}
    assert all(i["pendingMove"]["yourTurn"] is True for i in moved)


async def _move_now(api: httpx.AsyncClient, coach_headers: dict[str, str], session_id: str, preview: dict, **extra: object) -> httpx.Response:
    return await api.post(
        "/v1/coach/move-now",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "19:00"}, "version": preview["version"], "reasonKey": "court_availability", **extra},
    )


async def test_move_now_moves_at_once_and_families_say_ok(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    [before] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    assert moved.status_code == 200, moved.text[:400]
    card = moved.json()["card"]
    assert (card["state"], card["appliedBy"]) == ("applied", "move_now")
    assert len(moved.json()["movedDates"]) == 1
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert session["starts_at"] != before["starts_at"]
    rows = await db.db.query("SELECT status, moved_by_coach FROM bookings WHERE session_id = $1", [session_id])
    assert [(r["status"], r["moved_by_coach"]) for r in rows] == [("confirmed", True), ("confirmed", True)]
    seen = (await api.get(f"/v1/move-requests/{card['changeId']}", headers=mine)).json()
    assert [p["answer"] for p in seen["players"]] == ["told", "told"]
    ok = await api.post(f"/v1/move-requests/{card['changeId']}/ok", headers=keyed(mine), json={"version": seen["version"], "playerIds": [noah_id, leo_id]})
    assert ok.status_code == 200, ok.text[:300]
    assert [p["answer"] for p in ok.json()["players"]] == ["seen", "seen"]


async def test_move_now_on_an_open_request_counts_answers(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "no"}]},
    )
    assert answered.status_code == 200, answered.text[:300]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    counted = coach_card["counts"]["accepted"] + coach_card["counts"]["declined"]
    now = await api.post(
        f"/v1/coach/move-requests/{change_id}/move-now",
        headers=keyed(coach_headers),
        json={"version": coach_card["version"], "seenAnswered": counted},
    )
    assert now.status_code == 200, now.text[:400]
    assert (now.json()["card"]["state"], now.json()["card"]["appliedBy"]) == ("applied", "move_now")
    [noah] = await db.db.query("SELECT status, move_off_change_id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, noah_id])
    assert (noah["status"], noah["move_off_change_id"]) == ("cancelled", change_id)
    [leo] = await db.db.query("SELECT status, moved_by_coach FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    assert (leo["status"], leo["moved_by_coach"]) == ("confirmed", True)


async def test_move_now_refuses_when_an_answer_came_in(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, _leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:300]
    now = await api.post(
        f"/v1/coach/move-requests/{change_id}/move-now", headers=keyed(coach_headers), json={"version": coach_card["version"], "seenAnswered": 0}
    )
    assert refusal(now) == (409, "conflict", "version_changed")
    rows = await db.db.query("SELECT state FROM move_dates WHERE change_id = $1", [change_id])
    assert [r["state"] for r in rows] == ["open"]


async def test_retract_keeps_the_current_time(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _, _, _ = await _paid_class(api)
    [before] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    kept = await api.post(f"/v1/coach/move-requests/{change_id}/retract", headers=keyed(coach_headers), json={"version": coach_card["version"]})
    assert kept.status_code == 200, kept.text[:300]
    assert (kept.json()["state"], kept.json()["endReason"]) == ("ended", "kept")
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert session["starts_at"] == before["starts_at"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    assert seen["state"] == "ended"


async def test_cant_make_it_comes_off_free_after_move_now(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    assert moved.status_code == 200, moved.text[:400]
    change_id = moved.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    off = await api.post(f"/v1/move-requests/{change_id}/cant-make-it", headers=keyed(mine), json={"version": seen["version"], "playerIds": [leo_id]})
    assert off.status_code == 200, off.text[:400]
    [leo] = await db.db.query("SELECT status, move_off_change_id, moved_by_coach FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    assert (leo["status"], leo["move_off_change_id"]) == ("cancelled", change_id)
    fresh = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    ok = await api.post(f"/v1/move-requests/{change_id}/ok", headers=keyed(mine), json={"version": fresh["version"], "playerIds": [noah_id]})
    assert ok.status_code == 200, ok.text[:300]
    [noah] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, noah_id])
    assert noah["status"] == "confirmed"


async def test_yes_sayer_has_no_task_and_no_buttons_after_the_move(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "no"}, {"playerId": leo_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    [leo] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    detail = (await api.get(f"/v1/bookings/{leo['id']}", headers=mine)).json()
    assert detail["moveAsk"] is None
    assert detail["rescheduledFrom"] is None
    assert (detail["moveRequest"]["state"], detail["moveRequest"]["allowed"]) == ("applied", [])
    assert [p["allowed"] for p in detail["moveRequest"]["players"]] == [[]] * len(detail["moveRequest"]["players"])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    assert (await api.get(f"/v1/bookings/{leo['id']}", headers=mine)).json()["moveRequest"] is None
    [row] = await db.db.query("SELECT move_answered_at FROM bookings WHERE id = $1", [leo["id"]])
    assert row["move_answered_at"] is not None


async def _repeat_offering(api: httpx.AsyncClient, coach_headers: dict[str, str], weekdays: list[int] | None = None, weeks: int | None = None) -> str:
    import datetime

    start = (datetime.date.today() + datetime.timedelta(days=2)).isoformat()
    body: dict[str, object] = {
        "kind": "private",
        "title": "Thursday Night",
        "audience": "all",
        "capacity": 1,
        "priceCents": 9000,
        "methods": ["card"],
        "startDate": start,
        "repeatWeekdays": weekdays if weekdays is not None else [1, 2, 3, 4],
        "startTime": "18:00",
        "durationMinutes": 60,
        "allowOverlap": True,
        "holidays": "keep",
    }
    if weeks is not None:
        body["endDate"] = (datetime.date.today() + datetime.timedelta(days=1 + 7 * weeks)).isoformat()
    offered = await api.post("/v1/coach/offerings", headers=keyed(coach_headers), json=body)
    assert offered.is_success, offered.text[:300]
    return offered.json()["offering"]["id"]


async def test_card_carries_finished_if_accepts_sentence(api: httpx.AsyncClient) -> None:
    _teacher, coach_headers, _, _headers, session_id, _, _booking_id, _ = await _solo(api)
    preview = await _preview(api, coach_headers, session_id)
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "19:00"}, "version": preview["version"], "reasonKey": "court_availability", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    first = asked.json()["card"]["dates"][0]["bookings"][0]["ifAccepts"]
    assert first["short"].startswith("If you accept: free to cancel until ")
    assert " at " in first["long"] and first["long"].startswith("If you accept: free to cancel until ")
    _, class_coach, _, _, class_session, _, _, _ = await _paid_class(api)
    class_preview = await _preview(api, class_coach, class_session)
    class_asked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(class_coach),
        json={"wish": {"sessionId": class_session, "startTime": "19:00"}, "version": class_preview["version"], "reasonKey": "court_availability"},
    )
    assert class_asked.status_code == 201, class_asked.text[:400]
    assert class_asked.json()["card"]["dates"][0]["bookings"][0]["ifAccepts"]["short"].startswith("If the class moves:")


async def test_multi_date_card_uses_each_date_own_money(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    offering_id = await _repeat_offering(api, coach_headers)
    session_ids = await _session_ids(offering_id)
    assert len(session_ids) >= 2
    maya = await world.player("Maya Chen")
    headers = await on_the_phone(maya)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    made_ids = []
    for i, session_id in enumerate(session_ids[:2]):
        made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player["id"]], "method": "card"})
        assert made.status_code == 201, made.text[:300]
        if i == 0:
            await _pay(api, headers, made.json()["booking"]["id"])
        made_ids.append(made.json()["booking"]["id"])
    rows = await db.db.query("SELECT id, starts_at, ends_at FROM sessions WHERE id = ANY($1) ORDER BY starts_at", [session_ids[:2]])
    change_id = f"chg_{uuid4().hex}"
    await db.db.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, state, applied_by, reason_key, answer_by)"
        " VALUES ($1, 'class', 'coach', $2, $3, 'applied', 'move_now', 'court_availability', $4)",
        [change_id, teacher["userId"], teacher["providerId"], rows[0]["starts_at"]],
    )
    for row in rows:
        await db.db.query(
            "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at, state)"
            " VALUES ($1, $2, $3, '{time}', $4, $5, $4, $5, 'moved')",
            [f"mdt_{uuid4().hex}", change_id, row["id"], row["starts_at"], row["ends_at"]],
        )
    await db.db.query(
        "INSERT INTO move_answers (change_id, player_id, family_user_id, answer) VALUES ($1, $2, $3, 'told')",
        [change_id, player["id"], maya["userId"]],
    )
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    assert len(seen["dates"]) == 2
    first, second = seen["dates"]
    assert first["bookings"][0]["bookingId"] != second["bookings"][0]["bookingId"]
    assert first["bookings"][0]["back"]["totalCents"] != second["bookings"][0]["back"]["totalCents"]


async def test_cant_make_it_peels_every_date_in_one_call(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    offering_id = await _repeat_offering(api, coach_headers)
    session_ids = await _session_ids(offering_id)
    assert len(session_ids) >= 4
    maya = await world.player("Maya Chen")
    headers = await on_the_phone(maya)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    for session_id in session_ids[:4]:
        made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player["id"]], "method": "card"})
        assert made.status_code == 201, made.text[:300]
        await _pay(api, headers, made.json()["booking"]["id"])
    rows = await db.db.query("SELECT id, starts_at, ends_at FROM sessions WHERE id = ANY($1) ORDER BY starts_at", [session_ids[:4]])
    change_id = f"chg_{uuid4().hex}"
    await db.db.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, state, applied_by, reason_key, answer_by)"
        " VALUES ($1, 'class', 'coach', $2, $3, 'applied', 'move_now', 'court_availability', $4)",
        [change_id, teacher["userId"], teacher["providerId"], rows[0]["starts_at"]],
    )
    for row in rows:
        await db.db.query(
            "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at, state)"
            " VALUES ($1, $2, $3, '{time}', $4, $5, $4, $5, 'moved')",
            [f"mdt_{uuid4().hex}", change_id, row["id"], row["starts_at"], row["ends_at"]],
        )
    await db.db.query(
        "INSERT INTO move_answers (change_id, player_id, family_user_id, answer) VALUES ($1, $2, $3, 'told')",
        [change_id, player["id"], maya["userId"]],
    )
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    assert len(seen["dates"]) == 4
    off = await api.post(f"/v1/move-requests/{change_id}/cant-make-it", headers=keyed(headers), json={"version": seen["version"], "playerIds": [player["id"]]})
    assert off.status_code == 200, off.text[:400]
    card = off.json()
    states = [(d["state"], d["bookings"][0]["state"]) for d in card["dates"]]
    assert states == [("moved", "off")] * 4
    backs = [d["bookings"][0]["back"]["totalCents"] for d in card["dates"]]
    assert len(set(backs)) == 1 and backs[0] > 9000
    [answer] = await db.db.query("SELECT answer, back_total_cents FROM move_answers WHERE change_id = $1", [change_id])
    assert answer["back_total_cents"] == 4 * backs[0]
    assert answer["answer"] == "cant"
    left = await db.db.query("SELECT status FROM bookings WHERE session_id = ANY($1) AND player_id = $2", [session_ids[:4], player["id"]])
    assert [b["status"] for b in left] == ["cancelled"] * 4
    again = await api.post(
        f"/v1/move-requests/{change_id}/cant-make-it", headers=keyed(headers), json={"version": card["version"], "playerIds": [player["id"]]}
    )
    assert again.status_code == 200, again.text[:300]
    assert [(d["state"], d["bookings"][0]["state"]) for d in again.json()["dates"]] == [("moved", "off")] * 4


async def _hours(api: httpx.AsyncClient, teacher: dict, coach_headers: dict[str, str]) -> None:
    import datetime

    from app.core import clock
    from app.shared import time as time_

    await db.db.query("UPDATE providers SET private_minutes = 60, rate_private_cents = 9000 WHERE id = $1", [teacher["providerId"]])
    made_court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center"})
    assert made_court.status_code == 201, made_court.text[:200]
    day = (datetime.date.today() + datetime.timedelta(days=3)).isoformat()
    read = (await api.get("/v1/coach/availability", headers=coach_headers, params={"from": day, "to": day})).json()
    starts = time_.zoned_to_utc(day, "09:00", read["timezone"])
    ends = time_.zoned_to_utc(day, "12:00", read["timezone"])
    added = await api.post(
        "/v1/coach/availability",
        headers=keyed(coach_headers),
        json={
            "date": day,
            "startsAt": clock.iso(starts),
            "endsAt": clock.iso(ends),
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": read["revision"],
            "range": {"from": day, "to": day},
        },
    )
    assert added.status_code == 201, added.text[:200]


async def _solo(
    api: httpx.AsyncClient, teacher: dict | None = None, coach_headers: dict[str, str] | None = None
) -> tuple[dict, dict[str, str], dict, dict[str, str], str, str, str, str]:
    if teacher is None or coach_headers is None:
        teacher, coach_headers = await _coach(api)
    await _hours(api, teacher, coach_headers)
    offering_id = await _repeat_offering(api, coach_headers)
    session_id = (await _session_ids(offering_id))[0]
    maya = await world.player("Maya Chen")
    headers = await on_the_phone(maya)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player["id"]], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    await _pay(api, headers, made.json()["booking"]["id"])
    return teacher, coach_headers, maya, headers, session_id, player["id"], made.json()["booking"]["id"], offering_id


async def test_player_asks_and_coach_accepts(api: httpx.AsyncClient) -> None:
    _teacher, coach_headers, _, headers, session_id, _, booking_id, _ = await _solo(api)
    [before] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    assert targets["allowed"] is True
    assert targets["version"] and targets["current"]["freeCancelUntil"] and [c["name"] for c in targets["places"]] == ["Center"]
    assert targets["times"], "coach free times should offer slots"
    picked = targets["times"][0]
    assert picked["ref"] and picked["freeCancelUntil"] and picked["chargedAtOnce"] is False
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": picked["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    card = asked.json()
    assert (card["askedBy"], card["kind"], card["state"]) == ("player", "one_on_one", "open")
    [waiting] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert waiting["starts_at"] == before["starts_at"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{card['changeId']}", headers=coach_headers)).json()
    yes = await api.post(
        f"/v1/coach/move-requests/{card['changeId']}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "yes"}
    )
    assert yes.status_code == 200, yes.text[:400]
    assert (yes.json()["card"]["state"], yes.json()["card"]["coachAnswer"]) == ("applied", "yes")
    assert len(yes.json()["movedDates"]) == 1
    [moved] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert moved["starts_at"] != before["starts_at"]


async def test_coach_declines_and_cancels_when_asked(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, headers, _session_id, _, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "cancel"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    no = await api.post(f"/v1/coach/move-requests/{change_id}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "no"})
    assert no.status_code == 200, no.text[:400]
    assert (no.json()["card"]["state"], no.json()["card"]["endReason"]) == ("ended", "declined")
    assert no.json()["card"]["dates"][0]["state"] == "cancelled"
    [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert booking["status"] == "cancelled"


async def _hitting_solo(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], dict, dict[str, str], str, str, str, str]:
    teacher, coach_headers = await _coach(api)
    await _hours(api, teacher, coach_headers)
    await db.db.query("UPDATE providers SET offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 5000 WHERE id = $1", [teacher["providerId"]])
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "hitting",
            "title": "Friday Hit",
            "audience": "all",
            "capacity": 1,
            "priceCents": 6000,
            "methods": ["card"],
            "startDate": (date.today() + timedelta(days=2)).isoformat(),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    session_id = (await _session_ids(offered.json()["offering"]["id"]))[0]
    maya = await world.player("Maya Chen")
    headers = await on_the_phone(maya)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player["id"]], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    await _pay(api, headers, made.json()["booking"]["id"])
    return teacher, coach_headers, maya, headers, session_id, player["id"], made.json()["booking"]["id"], offered.json()["offering"]["id"]


async def test_too_late_names_session_for_hitting(api: httpx.AsyncClient) -> None:
    _, _, _, hit_headers, _, _, hit_booking, _ = await _hitting_solo(api)
    _, _, _, les_headers, _, _, les_booking, _ = await _solo(api)
    [hit_session] = await db.db.query("SELECT s.starts_at FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1", [hit_booking])
    business_at((hit_session["starts_at"] - timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    hit_targets = (await api.get(f"/v1/bookings/{hit_booking}/move-targets", headers=hit_headers)).json()
    assert hit_targets["allowed"] is False
    assert "too close to the session" in hit_targets["reason"], hit_targets["reason"]
    [les_session] = await db.db.query("SELECT s.starts_at FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1", [les_booking])
    business_at((les_session["starts_at"] - timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    les_targets = (await api.get(f"/v1/bookings/{les_booking}/move-targets", headers=les_headers)).json()
    assert les_targets["allowed"] is False
    assert "too close to the lesson" in les_targets["reason"], les_targets["reason"]


async def test_preview_names_the_answerer_for_parent_managed(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    assert preview["booked"]["countAs"] == "families"
    assert preview["booked"]["names"] == ["Dave"]


async def test_too_late_to_ask_unless_no_fee(api: httpx.AsyncClient) -> None:
    fee_teacher, fee_headers = await _coach(api, "Alex Rivera")
    free_teacher, free_headers = await _coach(api, "Sam Lee")
    await db.db.query("UPDATE providers SET late_cancel_fee_pct = 0 WHERE id = $1", [free_teacher["providerId"]])
    _, _, _, headers, _, _, fee_booking, _ = await _solo(api, fee_teacher, fee_headers)
    _, _, _, free_headers2, _, _, free_booking, _ = await _solo(api, free_teacher, free_headers)
    [session] = await db.db.query("SELECT s.starts_at FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1", [fee_booking])
    business_at((session["starts_at"] - timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    late_targets = (await api.get(f"/v1/bookings/{fee_booking}/move-targets", headers=headers)).json()
    assert late_targets["allowed"] is False
    refused = await api.post(
        f"/v1/bookings/{fee_booking}/move-requests",
        headers=keyed(headers),
        json={"version": late_targets["version"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert refusal(refused) == (409, "conflict", "too_late")
    free_targets = (await api.get(f"/v1/bookings/{free_booking}/move-targets", headers=free_headers2)).json()
    assert free_targets["allowed"] is True


async def test_player_asks_place_only(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, headers, _session_id, _, booking_id, _ = await _solo(api)
    before = (await api.get(f"/v1/bookings/{booking_id}", headers=headers)).json()["session"]["locationName"]
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Central Park Courts"})
    assert court.status_code in (200, 201), court.text[:300]
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    assert {"courtId": court.json()["id"], "name": "Central Park Courts"} in targets["places"]
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "place": {"courtId": court.json()["id"]}, "reasonKey": "court_availability", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    yes = await api.post(f"/v1/coach/move-requests/{change_id}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "yes"})
    assert yes.status_code == 200, yes.text[:400]
    moved = (await api.get(f"/v1/bookings/{booking_id}", headers=headers)).json()["session"]["locationName"]
    assert moved != before


async def test_player_retracts_own_request(api: httpx.AsyncClient) -> None:
    _, _coach_headers, _, headers, _session_id, _, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    back = await api.post(f"/v1/move-requests/{change_id}/retract", headers=keyed(headers), json={"version": seen["version"]})
    assert back.status_code == 200, back.text[:300]
    assert (back.json()["state"], back.json()["endReason"]) == ("ended", "kept")


async def test_second_ask_replaces_first_then_cancel_ends_it(api: httpx.AsyncClient) -> None:
    from app.core.db import tx
    from app.domains.bookings.service.move_cancel import end_open_requests

    _, coach_headers, maya, headers, _session_id, _, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    first = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert first.status_code == 201, first.text[:400]
    second = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={
            "version": targets["version"],
            "time": targets["times"][0]["ref"],
            "reasonKey": "court_availability",
            "ifDeclined": "keep",
            "supersedes": first.json()["changeId"],
        },
    )
    assert second.status_code == 201, second.text[:400]
    assert second.json()["changeId"] != first.json()["changeId"]
    [booking] = await db.db.query("SELECT * FROM bookings WHERE id = $1", [booking_id])
    async with tx() as t:
        await end_open_requests(t, booking=dict(booking), ended_by_user_id=maya["userId"])
    coach_card = (await api.get(f"/v1/coach/move-requests/{second.json()['changeId']}", headers=coach_headers)).json()
    assert coach_card["state"] == "ended"
    stale = await api.post(
        f"/v1/coach/move-requests/{second.json()['changeId']}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "yes"}
    )
    assert refusal(stale) == (409, "conflict", "request_ended")


async def _four_mondays(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], list[str], str, list[str]]:
    _teacher, coach_headers = await _coach(api)
    offering_id = await _repeat_offering(api, coach_headers, [0], 4)
    session_ids = await _session_ids(offering_id)
    assert len(session_ids) == 4
    maya = await world.player("Maya Chen")
    headers = await on_the_phone(maya)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    booking_ids = []
    for session_id in session_ids:
        made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player["id"]], "method": "card"})
        assert made.status_code == 201, made.text[:300]
        await _pay(api, headers, made.json()["booking"]["id"])
        booking_ids.append(made.json()["booking"]["id"])
    return coach_headers, headers, session_ids, player["id"], booking_ids


async def test_all_from_then_on_one_yes_moves_four(api: httpx.AsyncClient) -> None:
    coach_headers, headers, session_ids, player_id, _ = await _four_mondays(api)
    wish = {"sessionId": session_ids[0], "scope": "from_then_on", "startTime": "19:00"}
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    preview = glimpse.json()
    assert [entry["sessionId"] for entry in preview["dates"]] == session_ids
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": preview["version"], "reasonKey": "court_availability", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    assert seen["counts"] == {"accepted": 0, "declined": 0, "pending": 1, "total": 1}
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(headers),
        json={"version": seen["version"], "answers": [{"playerId": player_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    card = answered.json()["card"]
    assert (card["state"], card["appliedBy"]) == ("applied", "answers")
    assert sorted(ref["sessionId"] for ref in answered.json()["movedDates"]) == sorted(session_ids)
    rows = await db.db.query(
        "SELECT s.id, s.starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = ANY($1)", [session_ids]
    )
    assert len(rows) == 4
    from app.shared import time as ttime

    assert all(str(ttime.zoned_parts(row["starts_at"], row["timezone"])["time"]) == "19:00" for row in rows)


async def test_all_from_then_on_decline_cancels_every_date(api: httpx.AsyncClient) -> None:
    coach_headers, headers, session_ids, player_id, booking_ids = await _four_mondays(api)
    wish = {"sessionId": session_ids[0], "scope": "from_then_on", "startTime": "19:00"}
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "court_availability", "ifDeclined": "cancel"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(headers),
        json={"version": seen["version"], "answers": [{"playerId": player_id, "choice": "no"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    assert answered.json()["card"]["state"] == "ended"
    rows = await db.db.query("SELECT id, status FROM bookings WHERE id = ANY($1)", [booking_ids])
    assert [row["status"] for row in rows] == ["cancelled"] * 4
    [answer] = await db.db.query("SELECT back_total_cents, back_json FROM move_answers WHERE change_id = $1 AND player_id = $2", [change_id, player_id])
    assert answer["back_total_cents"] > 0
    import json as _json

    back = answer["back_json"]
    back = _json.loads(back) if isinstance(back, str) else (back or {})
    assert len(back.get("dates", {})) == 4
    again = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(headers),
        json={"version": seen["version"], "answers": [{"playerId": player_id, "choice": "no"}]},
    )
    assert again.status_code == 409


async def test_move_targets_after_start_names_messaging_coach(api: httpx.AsyncClient) -> None:
    _, _, _, headers, session_id, _, booking_id, _ = await _solo(api)
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '50 minutes' WHERE id = $1", [session_id])
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    assert targets["allowed"] is False
    assert targets["reasonCode"] == "session_started"
    assert targets["reason"] == "It has started, so it can’t be changed here. Message Alex instead."


async def test_preview_counts_families_for_children(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    assert preview["booked"]["countAs"] == "families"


async def test_preview_counts_players_for_self_booked_adults(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _, _, _ = await _solo(api)
    preview = await _preview(api, coach_headers, session_id)
    assert preview["booked"]["countAs"] == "players"


async def test_coach_moves_to_a_place_name(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    wish = {"sessionId": session_id, "place": {"text": "Pier 62 Courts"}}
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    assert glimpse.json()["dates"][0]["new"]["place"] == "Pier 62 Courts"
    asked = await api.post(
        "/v1/coach/move-requests", headers=keyed(coach_headers), json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "court_availability"}
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "yes"}, {"playerId": leo_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    assert answered.json()["card"]["state"] == "applied"
    [session] = await db.db.query("SELECT location_name FROM sessions WHERE id = $1", [session_id])
    assert session["location_name"] == "Pier 62 Courts"


async def test_camp_day_wish_is_refused_with_a_clear_reason(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    _ = teacher
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"dayId": "day_123", "startTime": "19:00"}})
    assert glimpse.status_code == 400, glimpse.text[:200]
    assert glimpse.json()["error"]["details"].get("reason") == "camp_days_not_yet"


async def test_move_targets_match_open_times(api: httpx.AsyncClient) -> None:
    teacher, _coach_headers, _, headers, _, _, booking_id, _ = await _solo(api)
    [provider] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    listed = (await api.get(f"/v1/coaches/{provider['slug']}/open-times", headers=headers)).json()
    slots = [slot["startsAt"] for day in listed["days"] for slot in day["slots"]]
    assert slots, "coach should publish free times"
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    assert targets["allowed"] is True
    assert [t["startsAt"] for t in targets["times"]] == slots
    assert all(t["sessionId"] == "" for t in targets["times"])


async def test_class_targets_keep_class_dates(api: httpx.AsyncClient) -> None:
    _, _, _, mine, session_id, _, _, offering_id = await _paid_class(api)
    [booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 LIMIT 1", [session_id])
    targets = (await api.get(f"/v1/bookings/{booking['id']}/move-targets", headers=mine)).json()
    [session] = await db.db.query("SELECT kind FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [session_id])
    assert session["kind"] == "group"
    if targets["times"]:
        assert all(t["sessionId"] for t in targets["times"])
        ids = await _session_ids(offering_id)
        assert all(t["sessionId"] in ids for t in targets["times"])


async def test_the_waitlist_is_not_asked_and_not_counted(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    await db.db.query("UPDATE sessions SET capacity = 2 WHERE id = $1", [session_id])
    other = await on_the_phone(await world.player("Rosa Diaz"))
    kid = await api.post("/v1/players", headers=keyed(other), json={"displayName": "Mia", "birthYear": 2016, "guardianConsent": True})
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid.json()["id"]])
    waiting = await api.post("/v1/bookings", headers=keyed(other), json={"sessionId": session_id, "playerIds": [kid.json()["id"]]})
    assert waiting.status_code == 201, waiting.text[:400]
    [row] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, kid.json()["id"]])
    assert row["status"] == "waitlisted"
    preview = await _preview(api, coach_headers, session_id)
    card = (await _ask(api, coach_headers, session_id, preview)).json()["card"]
    assert card["counts"] == {"accepted": 0, "declined": 0, "pending": 2, "total": 2}
    assert {p["playerId"] for p in card["players"]} == {noah_id, leo_id}
    assert (await api.get(f"/v1/move-requests/{card['changeId']}", headers=other)).status_code == 404
    seen = (await api.get(f"/v1/move-requests/{card['changeId']}", headers=mine)).json()
    assert seen["counts"]["total"] == 2


async def test_coach_card_allows_answering_a_player_ask(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, headers, _, _, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    assert coach_card["allowed"] == ["answer"]
    yes = await api.post(f"/v1/coach/move-requests/{change_id}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "yes"})
    assert yes.status_code == 200, yes.text[:400]
    assert yes.json()["card"]["allowed"] == []


async def test_coach_card_allows_declining_a_player_ask(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, headers, _, _, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    assert coach_card["allowed"] == ["answer"]
    no = await api.post(f"/v1/coach/move-requests/{change_id}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "no"})
    assert no.status_code == 200, no.text[:400]
    assert no.json()["card"]["state"] == "ended"


async def test_160_open_invite_moves_without_if_declined(api: httpx.AsyncClient) -> None:
    from app.domains.connections.service.connections import accept_request, request_connection

    teacher, coach_headers = await _coach(api)
    parent, _, maya_id, _ = await _family(api)
    asked = await request_connection(db.db, parent, teacher["userId"], None)
    await accept_request(db.db, teacher, asked["requestId"])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="18:00", forPlayerId=maya_id)
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    [invited] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, maya_id])
    assert invited["status"] == "invited"
    preview = await _preview(api, coach_headers, session_id)
    assert preview["onlyInvited"] is True
    assert preview["booked"]["names"] == ["Dave"]
    moved = await _ask(api, coach_headers, session_id, preview)
    assert moved.status_code == 200, moved.text[:400]
    assert moved.json()["card"] is None
    assert moved.json()["movedDates"][0]["sessionId"] == session_id
    [after] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, maya_id])
    assert after["status"] == "invited"


async def _bodies(thread_id: str) -> list[tuple[str, str]]:
    rows = await db.db.query("SELECT audience, body FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread_id])
    return [(r["audience"], r["body"]) for r in rows]


async def _threads(teacher: dict, parent: dict, offering_id: str) -> tuple[str, str]:
    return await direct_thread(db.db, teacher["providerId"], parent["userId"]), await offering_thread(db.db, teacher["providerId"], offering_id)


async def test_chat_coach_ask_posts_both_lines_once(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, _, session_id, _, _, offering_id = await _paid_class(api)
    private_id, class_id = await _threads(teacher, parent, offering_id)
    before_private, before_class = await _bodies(private_id), await _bodies(class_id)
    preview = await _preview(api, coach_headers, session_id)
    asked = await _ask(api, coach_headers, session_id, preview)
    assert asked.status_code == 201, asked.text[:400]
    private, class_lines = await _bodies(private_id), await _bodies(class_id)
    assert [audience for audience, _ in private[len(before_private) :]] == ["coach", "others"]
    assert all("asked to move" in body for _, body in private[len(before_private) :])
    assert [audience for audience, _ in class_lines[len(before_class) :]] == ["coach", "others"]
    assert all("asked to move" in body for _, body in class_lines[len(before_class) :])


async def test_chat_player_ask_posts_private_line(api: httpx.AsyncClient) -> None:
    teacher, _, maya, headers, _, _, booking_id, _ = await _solo(api)
    private_id = await direct_thread(db.db, teacher["providerId"], maya["userId"])
    before = await _bodies(private_id)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    bodies = await _bodies(private_id)
    assert [audience for audience, _ in bodies[len(before) :]] == ["coach", "others"]
    assert all("asked to move" in body for _, body in bodies[len(before) :])


async def test_chat_answer_posts_once_and_second_tap_adds_none(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, mine, session_id, noah_id, _, offering_id = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    private_id, _ = await _threads(teacher, parent, offering_id)
    before = await _bodies(private_id)
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    yes = await api.post(
        f"/v1/move-requests/{change_id}/answers", headers=keyed(mine), json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "yes"}]}
    )
    assert yes.status_code == 200, yes.text[:400]
    after = await _bodies(private_id)
    assert len(after) == len(before) + 2
    again = await api.post(
        f"/v1/move-requests/{change_id}/answers", headers=keyed(mine), json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "yes"}]}
    )
    assert again.status_code == 409, again.text[:400]
    assert await _bodies(private_id) == after


async def test_chat_ok_and_cant_post_answer_lines(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, mine, session_id, noah_id, leo_id, offering_id = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    assert moved.status_code == 200, moved.text[:400]
    change_id = moved.json()["card"]["changeId"]
    private_id, _ = await _threads(teacher, parent, offering_id)
    before = await _bodies(private_id)
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    ok = await api.post(f"/v1/move-requests/{change_id}/ok", headers=keyed(mine), json={"version": seen["version"], "playerIds": [noah_id]})
    assert ok.status_code == 200, ok.text[:400]
    assert len(await _bodies(private_id)) == len(before) + 2
    fresh = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    off = await api.post(f"/v1/move-requests/{change_id}/cant-make-it", headers=keyed(mine), json={"version": fresh["version"], "playerIds": [leo_id]})
    assert off.status_code == 200, off.text[:400]
    assert len(await _bodies(private_id)) == len(before) + 4


async def test_chat_move_now_posts_moved_line_once(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, _, session_id, _, _, offering_id = await _paid_class(api)
    private_id, class_id = await _threads(teacher, parent, offering_id)
    before_private, before_class = await _bodies(private_id), await _bodies(class_id)
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    assert moved.status_code == 200, moved.text[:400]
    assert moved.json()["card"]["state"] == "applied"
    private, class_lines = await _bodies(private_id), await _bodies(class_id)
    assert private == before_private
    assert [audience for audience, _ in class_lines[len(before_class) :]] == ["coach", "others"]
    assert all("moved" in body for _, body in class_lines[len(before_class) :])
    await _move_now(api, coach_headers, session_id, preview)
    assert await _bodies(private_id) == private
    assert await _bodies(class_id) == class_lines


async def test_family_opens_the_app_after_move_now(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    assert moved.json()["card"]["state"] == "applied"
    for path in ("/v1/todo", "/v1/todo/thread"):
        seen = await api.get(path, headers=mine)
        assert seen.status_code == 200, (path, seen.text[:300])


async def test_chat_coach_answer_stays_silent(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, maya, headers, _, _, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    change_id = asked.json()["changeId"]
    private_id = await direct_thread(db.db, teacher["providerId"], maya["userId"])
    before = await _bodies(private_id)
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    yes = await api.post(f"/v1/coach/move-requests/{change_id}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "yes"})
    assert yes.status_code == 200, yes.text[:400]
    assert yes.json()["card"]["state"] == "applied"
    assert await _bodies(private_id) == before


async def test_chat_retract_posts_kept_line(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, _, session_id, _, _, offering_id = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    asked = await _ask(api, coach_headers, session_id, preview)
    change_id, version = asked.json()["card"]["changeId"], asked.json()["card"]["version"]
    private_id, _ = await _threads(teacher, parent, offering_id)
    before = await _bodies(private_id)
    back = await api.post(f"/v1/coach/move-requests/{change_id}/retract", headers=keyed(coach_headers), json={"version": version})
    assert back.status_code == 200, back.text[:400]
    assert len(await _bodies(private_id)) == len(before) + 2


async def test_chat_family_retract_posts_kept_line(api: httpx.AsyncClient) -> None:
    teacher, _, maya, headers, _, _, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    change_id, version = asked.json()["changeId"], asked.json()["version"]
    private_id = await direct_thread(db.db, teacher["providerId"], maya["userId"])
    before = await _bodies(private_id)
    back = await api.post(f"/v1/move-requests/{change_id}/retract", headers=keyed(headers), json={"version": version})
    assert back.status_code == 200, back.text[:400]
    assert len(await _bodies(private_id)) == len(before) + 2


async def test_chat_supersede_asks_again(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, _, session_id, _, _, offering_id = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    first = await _ask(api, coach_headers, session_id, preview)
    first_id = first.json()["card"]["changeId"]
    private_id, _ = await _threads(teacher, parent, offering_id)
    before = await _bodies(private_id)
    second = await _ask(api, coach_headers, session_id, preview, supersedes=first_id)
    assert second.status_code == 201, second.text[:400]
    [old] = await db.db.query("SELECT state FROM move_changes WHERE id = $1", [first_id])
    assert old["state"] == "replaced"
    assert len(await _bodies(private_id)) == len(before) + 2


async def test_chat_expire_posts_stays_line_once(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, parent, mine, session_id, noah_id, _, offering_id = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '1 minute' WHERE id = $1", [change_id])
    private_id, _ = await _threads(teacher, parent, offering_id)
    before = await _bodies(private_id)
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    late = await api.post(
        f"/v1/move-requests/{change_id}/answers", headers=keyed(mine), json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "yes"}]}
    )
    assert late.status_code == 409, late.text[:400]
    [change] = await db.db.query("SELECT state, end_reason FROM move_changes WHERE id = $1", [change_id])
    assert (change["state"], change["end_reason"]) == ("ended", "expired")
    after = await _bodies(private_id)
    assert [audience for audience, _ in after[len(before) :]] == ["coach", "others"]
    assert all("No answer in time" in body for _, body in after[len(before) :])
    again = await api.post(
        f"/v1/move-requests/{change_id}/answers", headers=keyed(mine), json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "yes"}]}
    )
    assert again.status_code == 409, again.text[:400]
    assert await _bodies(private_id) == after


async def test_chat_failure_rolls_back_the_request(api: httpx.AsyncClient, monkeypatch: object) -> None:
    import app.domains.bookings.service.move_cards as move_cards

    async def _boom(t: object, change_id: str) -> None:
        raise RuntimeError("chat is down")

    monkeypatch.setattr(move_cards, "post_change", _boom)  # type: ignore[attr-defined]
    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    [before] = await db.db.query("SELECT count(*) AS n FROM move_changes")
    asked = await _ask(api, coach_headers, session_id, preview)
    assert asked.status_code == 500, asked.text[:400]
    [after] = await db.db.query("SELECT count(*) AS n FROM move_changes")
    assert after["n"] == before["n"]


async def test_skipped_lock_does_not_poison_the_cancel(api: httpx.AsyncClient) -> None:
    import os

    from app.core.db import PooledDatabase
    from app.domains.bookings.repo import move_requests as move_repo
    from app.domains.bookings.service.move_cancel import _try_lock

    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    second = PooledDatabase(os.environ["DATABASE_URL"], 1)
    await second.open()
    try:
        async with tx() as held:
            await held.query(move_repo.LOCK_CHANGE, [change_id])
            async with second.tx() as t:
                assert await _try_lock(t, change_id) is None
                [row] = await t.query("SELECT 1 AS one")
                assert row["one"] == 1
    finally:
        await second.close()


async def test_cancelled_session_hides_the_closed_request(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, _, mine, session_id, noah_id, leo_id, _ = await _paid_class(api)
    [made] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, noah_id])
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": noah_id, "choice": "no"}, {"playerId": leo_id, "choice": "no"}]},
    )
    assert answered.status_code == 200, answered.text[:300]
    async with tx() as t:
        await cancel_session(t, teacher["providerId"], session_id, None)
    detail = (await api.get(f"/v1/bookings/{made['id']}", headers=mine)).json()
    assert detail["moveRequest"] is None
    page = (await api.get(f"/v1/coach/sessions/{session_id}", headers=coach_headers)).json()
    assert page["moveRequest"] is None


async def test_declined_cancel_keeps_the_request_for_its_sentence(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, headers, session_id, player_id, booking_id, _ = await _solo(api)
    preview = await _preview(api, coach_headers, session_id)
    asked = await _ask(api, coach_headers, session_id, preview, ifDeclined="cancel")
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    no = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(headers),
        json={"version": seen["version"], "answers": [{"playerId": player_id, "choice": "no"}]},
    )
    assert no.status_code == 200, no.text[:300]
    [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert booking["status"] == "cancelled"
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=headers)).json()
    assert detail["moveRequest"] is not None
    assert (detail["moveRequest"]["changeId"], detail["moveRequest"]["endReason"]) == (change_id, "declined")


async def test_cant_make_it_after_start_stays_told(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    change_id = moved.json()["card"]["changeId"]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '50 minutes' WHERE id = $1", [session_id])
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    off = await api.post(f"/v1/move-requests/{change_id}/cant-make-it", headers=keyed(mine), json={"version": seen["version"], "playerIds": [leo_id]})
    assert off.status_code == 409, off.text[:400]
    assert off.json()["error"]["details"]["reason"] == "request_ended"
    [answer] = await db.db.query("SELECT answer FROM move_answers WHERE change_id = $1 AND player_id = $2", [change_id, leo_id])
    assert answer["answer"] == "told"
    [leo] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    assert leo["status"] != "cancelled"


async def test_cant_make_it_after_ok_and_start_is_refused(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _, leo_id, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    change_id = moved.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    fine = await api.post(f"/v1/move-requests/{change_id}/ok", headers=keyed(mine), json={"version": seen["version"], "playerIds": [leo_id]})
    assert fine.status_code == 200, fine.text[:400]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '50 minutes' WHERE id = $1", [session_id])
    fresh = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    off = await api.post(f"/v1/move-requests/{change_id}/cant-make-it", headers=keyed(mine), json={"version": fresh["version"], "playerIds": [leo_id]})
    assert off.status_code == 409, off.text[:400]
    assert off.json()["error"]["details"]["reason"] == "request_ended"
    [answer] = await db.db.query("SELECT answer FROM move_answers WHERE change_id = $1 AND player_id = $2", [change_id, leo_id])
    assert answer["answer"] == "seen"
    [leo] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo_id])
    assert leo["status"] == "confirmed"


async def test_move_ask_answers_on_pool_of_one(api: httpx.AsyncClient) -> None:
    import os

    from app.core.db import PooledDatabase

    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    _, _, _, headers, _, _, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    outer = db.current()
    pool1 = PooledDatabase(os.environ["DATABASE_URL"], 1)
    await pool1.open()
    db.use(pool1)
    try:
        coach_ask = await asyncio.wait_for(_ask(api, coach_headers, session_id, preview), timeout=30)
        assert coach_ask.status_code == 201, coach_ask.text[:400]
        player_ask = await asyncio.wait_for(
            api.post(
                f"/v1/bookings/{booking_id}/move-requests",
                headers=keyed(headers),
                json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
            ),
            timeout=30,
        )
        assert player_ask.status_code == 201, player_ask.text[:400]
        [missing] = await db.db.query(
            "SELECT count(*) AS n FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id "
            "WHERE c.kind IN ('offering', 'event', 'group') AND m.alias IS NULL"
        )
        assert missing["n"] == 0
    finally:
        db.use(outer)
        await pool1.close()


async def test_lesson_move_onto_camp_day_asks_clash(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    day = world.in_days(3)
    camp = await world.camp(
        teacher, title="Winter Junior Camp", audience="all", schedule={"startDate": day, "endDate": day, "startTime": "09:00", "endTime": "12:00"}
    )
    assert camp["event"]["id"]
    lesson = await world.lesson(teacher, kind="private", capacity=1, audience="all", startDate=day, startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "startTime": "10:00"}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    assert [c["title"] for c in glimpse.json()["clashes"]] == ["Winter Junior Camp · up to 20 players"]
    preview = glimpse.json()
    blocked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "10:00"}, "version": preview["version"], "reasonKey": "court_availability"},
    )
    assert refusal(blocked) == (409, "conflict", "clash")
    allowed = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={
            "wish": {"sessionId": session_id, "startTime": "10:00"},
            "version": preview["version"],
            "reasonKey": "court_availability",
            "ifDeclined": "keep",
            "allowOverlap": True,
        },
    )
    assert allowed.status_code in (200, 201), allowed.text[:400]


async def test_lesson_move_onto_own_player_booking_asks_clash(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    other, _ = await _coach(api, "Sam Coach")
    day = world.in_days(3)
    theirs = await world.lesson(other, kind="group", capacity=6, audience="all", startDate=day, startTime="10:00")
    [theirs_id] = await _session_ids(theirs["offering"]["id"])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [teacher["userId"]])
    await db.db.query("UPDATE players SET tier = 'advanced' WHERE id = $1", [me["id"]])
    await world.booked(teacher, theirs_id, playerIds=[me["id"]])
    mine = await world.lesson(teacher, kind="private", capacity=1, audience="all", startDate=day, startTime="18:00")
    session_id = (await _session_ids(mine["offering"]["id"]))[0]
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "startTime": "10:00"}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    assert [c["title"] for c in glimpse.json()["clashes"]] == ["Clinic · up to 6 players"]


async def test_move_now_clears_the_other_place_field(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _, _, _ = await _paid_class(api)
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code in (200, 201), court.text[:300]
    await db.db.query("UPDATE sessions SET court_id = $2 WHERE id = $1", [session_id, court.json()["id"]])
    glimpse = await api.post(
        "/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "place": {"text": "Central Park Courts"}}}
    )
    assert glimpse.status_code == 200, glimpse.text[:300]
    moved = await api.post(
        "/v1/coach/move-now",
        headers=keyed(coach_headers),
        json={
            "wish": {"sessionId": session_id, "place": {"text": "Central Park Courts"}},
            "version": glimpse.json()["version"],
            "reasonKey": "court_availability",
        },
    )
    assert moved.status_code == 200, moved.text[:400]
    [row] = await db.db.query("SELECT court_id, location_name FROM sessions WHERE id = $1", [session_id])
    assert row["court_id"] is None and row["location_name"] == "Central Park Courts", row
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    day = session["starts_at"].astimezone(ZoneInfo("America/Los_Angeles")).strftime("%Y-%m-%d")
    mine_items = await _calendar(api, mine, day)
    assert next(i["place"] for i in mine_items if i.get("link", {}).get("sessionId") == session_id) == "Central Park Courts"
    back = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "place": {"courtId": court.json()["id"]}}})
    assert back.status_code == 200, back.text[:300]
    moved_back = await api.post(
        "/v1/coach/move-now",
        headers=keyed(coach_headers),
        json={
            "wish": {"sessionId": session_id, "place": {"courtId": court.json()["id"]}},
            "version": back.json()["version"],
            "reasonKey": "court_availability",
        },
    )
    assert moved_back.status_code == 200, moved_back.text[:400]
    [row] = await db.db.query("SELECT court_id, location_name FROM sessions WHERE id = $1", [session_id])
    assert row["court_id"] == court.json()["id"] and row["location_name"] is None, row
    mine_items = await _calendar(api, mine, day)
    assert next(i["place"] for i in mine_items if i.get("link", {}).get("sessionId") == session_id) == "Center Court"


async def test_session_edit_clears_the_other_place_field(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code in (200, 201), court.text[:300]
    lesson = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    parent = await world.player("Dave Places")
    await world.booked(parent, srow["id"])
    await db.db.query("UPDATE sessions SET court_id = $2 WHERE id = $1", [srow["id"], court.json()["id"]])
    edited = await api.patch(f"/v1/coach/sessions/{srow['id']}", headers=coach_headers, json={"locationName": "Central Park Courts"})
    assert edited.status_code == 200, edited.text[:300]
    [row] = await db.db.query("SELECT court_id, location_name FROM sessions WHERE id = $1", [srow["id"]])
    assert row["court_id"] is None and row["location_name"] == "Central Park Courts", row
    edited = await api.patch(f"/v1/coach/sessions/{srow['id']}", headers=coach_headers, json={"courtId": court.json()["id"]})
    assert edited.status_code == 200, edited.text[:300]
    [row] = await db.db.query("SELECT court_id, location_name FROM sessions WHERE id = $1", [srow["id"]])
    assert row == {"court_id": court.json()["id"], "location_name": None}, row


async def test_series_edit_clears_the_other_place_field(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code in (200, 201), court.text[:300]
    lesson = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour")
    [srow] = await db.db.query("SELECT id, offering_id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    edited = await api.patch(f"/v1/coach/sessions/{srow['id']}", headers=coach_headers, json={"locationName": "Central Park Courts"})
    assert edited.status_code == 200, edited.text[:300]
    [offering] = await db.db.query("SELECT court_id, location_name FROM offerings WHERE id = $1", [srow["offering_id"]])
    assert offering["court_id"] is None and offering["location_name"] == "Central Park Courts", offering
    [row] = await db.db.query("SELECT court_id, location_name FROM sessions WHERE id = $1", [srow["id"]])
    assert row == {"court_id": None, "location_name": None}, row
    edited = await api.patch(f"/v1/coach/sessions/{srow['id']}", headers=coach_headers, json={"courtId": court.json()["id"]})
    assert edited.status_code == 200, edited.text[:300]
    [offering] = await db.db.query("SELECT court_id, location_name FROM offerings WHERE id = $1", [srow["offering_id"]])
    assert offering == {"court_id": court.json()["id"], "location_name": None}, offering


async def test_place_clearing_mixes_move_and_edit(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code in (200, 201), court.text[:300]
    await db.db.query("UPDATE sessions SET location_name = 'Old Field' WHERE id = $1", [session_id])
    glimpse = await api.post(
        "/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "place": {"courtId": court.json()["id"]}}}
    )
    assert glimpse.status_code == 200, glimpse.text[:300]
    moved = await api.post(
        "/v1/coach/move-now",
        headers=keyed(coach_headers),
        json={
            "wish": {"sessionId": session_id, "place": {"courtId": court.json()["id"]}},
            "version": glimpse.json()["version"],
            "reasonKey": "court_availability",
        },
    )
    assert moved.status_code == 200, moved.text[:400]
    [row] = await db.db.query("SELECT court_id, location_name FROM sessions WHERE id = $1", [session_id])
    assert row == {"court_id": court.json()["id"], "location_name": None}, row
    edited = await api.patch(f"/v1/coach/sessions/{session_id}", headers=coach_headers, json={"locationName": "Central Park Courts"})
    assert edited.status_code == 200, edited.text[:300]
    [row] = await db.db.query("SELECT court_id, location_name FROM sessions WHERE id = $1", [session_id])
    assert row["court_id"] is None and row["location_name"] == "Central Park Courts", row


async def test_multi_date_card_sorts_by_date_with_each_date_rule(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    offering_id = await _repeat_offering(api, coach_headers)
    session_ids = await _session_ids(offering_id)
    assert len(session_ids) >= 3
    maya = await world.player("Maya Chen")
    headers = await on_the_phone(maya)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    for session_id in session_ids[:3]:
        made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player["id"]], "method": "card"})
        assert made.status_code == 201, made.text[:300]
        await _pay(api, headers, made.json()["booking"]["id"])
    rows = await db.db.query("SELECT id, starts_at, ends_at FROM sessions WHERE id = ANY($1) ORDER BY starts_at", [session_ids[:3]])
    change_id = f"chg_{uuid4().hex}"
    await db.db.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, state, applied_by, reason_key, answer_by)"
        " VALUES ($1, 'one_on_one', 'coach', $2, $3, 'open', NULL, 'court_availability', now() + interval '3 days')",
        [change_id, teacher["userId"], teacher["providerId"]],
    )
    [soon] = await db.db.query("SELECT now() + interval '2 hours' AS s, now() + interval '3 hours' AS e")
    for row in [rows[2], rows[0], rows[1]]:
        late = row["id"] == rows[1]["id"]
        await db.db.query(
            "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at, state)"
            " VALUES ($1, $2, $3, '{time}', $4, $5, $6, $7, 'open')",
            [
                f"mdt_{uuid4().hex}",
                change_id,
                row["id"],
                row["starts_at"],
                row["ends_at"],
                soon["s"] if late else row["starts_at"] + timedelta(days=7),
                soon["e"] if late else row["ends_at"] + timedelta(days=7),
            ],
        )
    await db.db.query(
        "INSERT INTO move_answers (change_id, player_id, family_user_id, answer) VALUES ($1, $2, $3, 'pending')",
        [change_id, player["id"], maya["userId"]],
    )
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    assert [d["old"]["startsAt"] for d in seen["dates"]] == sorted(d["old"]["startsAt"] for d in seen["dates"])
    first, second, third = (d["bookings"][0]["ifAccepts"]["short"] for d in seen["dates"])
    assert "free to cancel until" in first and "free to cancel until" in third, (first, third)
    assert "too late" in second, (first, second, third)
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [rows[0]["id"]])
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    assert [d["sessionId"] for d in seen["dates"]] == [rows[1]["id"], rows[2]["id"]], [d["sessionId"] for d in seen["dates"]]


async def test_unanswered_request_keeps_its_date_after_the_lesson(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _, _, _ = await _paid_class(api)
    asked = await _ask(api, coach_headers, session_id, await _preview(api, coach_headers, session_id))
    change_id = asked.json()["card"]["changeId"]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    await db.db.query("UPDATE move_dates SET old_starts_at = now() - interval '2 hours' WHERE change_id = $1", [change_id])
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '26 hours' WHERE id = $1", [change_id])
    card = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    assert (card["state"], card["endReason"], len(card["dates"])) == ("ended", "expired", 1)


async def test_answer_skips_started_date_and_moves_the_rest(api: httpx.AsyncClient) -> None:
    coach_headers, headers, session_ids, player_id, _ = await _four_mondays(api)
    wish = {"sessionId": session_ids[0], "scope": "from_then_on", "startTime": "19:00"}
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "court_availability", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [session_ids[0]])
    await db.db.query(
        "UPDATE move_dates SET old_starts_at = s.starts_at, old_ends_at = s.ends_at FROM sessions s"
        " WHERE move_dates.change_id = $1 AND move_dates.session_id = $2 AND s.id = $2",
        [change_id, session_ids[0]],
    )
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    assert [d["sessionId"] for d in seen["dates"]] == session_ids[1:]
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(headers),
        json={"version": seen["version"], "answers": [{"playerId": player_id, "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:400]
    assert sorted(ref["sessionId"] for ref in answered.json()["movedDates"]) == sorted(session_ids[1:])
    [stayed] = await db.db.query("SELECT state FROM move_dates WHERE change_id = $1 AND session_id = $2", [change_id, session_ids[0]])
    assert stayed["state"] == "stayed"


async def test_preview_clash_names_private_pupil(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    day = world.in_days(3)
    solo = await world.lesson(teacher, kind="private", capacity=1, audience="all", title="Private lesson", startDate=day, startTime="10:00")
    [pupil_id] = await _session_ids(solo["offering"]["id"])
    sarah = await world.player("Sarah Patel")
    made = await api.post("/v1/bookings", headers=keyed(await on_the_phone(sarah)), json={"sessionId": pupil_id, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    other = await world.lesson(teacher, kind="private", capacity=1, audience="all", startDate=day, startTime="18:00")
    session_id = (await _session_ids(other["offering"]["id"]))[0]
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "startTime": "10:00"}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    assert [c["title"] for c in glimpse.json()["clashes"]] == ["Private lesson · 1 player · Sarah Patel"]


async def test_card_clash_names_private_pupil(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    day = world.in_days(3)
    solo = await world.lesson(teacher, kind="private", capacity=1, audience="all", title="Private lesson", startDate=day, startTime="10:00")
    [pupil_id] = await _session_ids(solo["offering"]["id"])
    sarah = await world.player("Sarah Patel")
    headers = await on_the_phone(sarah)
    made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": pupil_id, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    other = await world.lesson(teacher, kind="private", capacity=1, audience="all", startDate=day, startTime="18:00")
    session_id = (await _session_ids(other["offering"]["id"]))[0]
    made2 = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "method": "cash"})
    assert made2.status_code == 201, made2.text[:300]
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "startTime": "10:00"}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={
            "wish": {"sessionId": session_id, "startTime": "10:00"},
            "version": glimpse.json()["version"],
            "reasonKey": "court_availability",
            "allowOverlap": True,
            "ifDeclined": "keep",
        },
    )
    assert asked.status_code == 201, asked.text[:400]
    seen = (await api.get(f"/v1/move-requests/{asked.json()['card']['changeId']}", headers=headers)).json()
    assert [c["title"] for c in seen["dates"][0]["bookings"][0]["clashes"]] == ["Private lesson · 1 player · Sarah Patel"]


async def _slot(api: httpx.AsyncClient, teacher: dict, coach_headers: dict[str, str], day_off: int, start: str, end: str, minutes: int = 60) -> None:
    import datetime

    from app.core import clock
    from app.shared import time as time_

    await db.db.query("UPDATE providers SET private_minutes = $2, rate_private_cents = 9000 WHERE id = $1", [teacher["providerId"], minutes])
    made_court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center"})
    assert made_court.status_code == 201, made_court.text[:200]
    day = (datetime.date.today() + datetime.timedelta(days=day_off)).isoformat()
    read = (await api.get("/v1/coach/availability", headers=coach_headers, params={"from": day, "to": day})).json()
    starts = time_.zoned_to_utc(day, start, read["timezone"])
    ends = time_.zoned_to_utc(day, end, read["timezone"])
    added = await api.post(
        "/v1/coach/availability",
        headers=keyed(coach_headers),
        json={
            "date": day,
            "startsAt": clock.iso(starts),
            "endsAt": clock.iso(ends),
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": read["revision"],
            "range": {"from": day, "to": day},
        },
    )
    assert added.status_code == 201, added.text[:200]


async def _booked_private(api: httpx.AsyncClient, minutes: int) -> tuple[dict, dict[str, str], dict[str, str], str, str]:
    teacher, coach_headers = await _coach(api)
    offering_id = await _repeat_offering(api, coach_headers)
    session_id = (await _session_ids(offering_id))[0]
    await db.db.query("UPDATE sessions SET ends_at = starts_at + $1 * interval '1 minute' WHERE id = $2", [minutes, session_id])
    maya = await world.player("Maya Chen")
    headers = await on_the_phone(maya)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [player["id"]], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    await _pay(api, headers, made.json()["booking"]["id"])
    return teacher, coach_headers, headers, session_id, made.json()["booking"]["id"]


async def test_ninety_minutes_into_sixty_refused_and_not_offered(api: httpx.AsyncClient) -> None:
    from app.domains.bookings.service.move_refs import free_ref

    teacher, coach_headers, headers, _session_id, booking_id = await _booked_private(api, 90)
    await _slot(api, teacher, coach_headers, 10, "10:00", "11:00")
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    free = [t for t in targets["times"] if t["sessionId"] == ""]
    assert free == [], [t["timeText"] for t in free]
    import datetime

    from app.shared import time as time_

    day = (datetime.date.today() + datetime.timedelta(days=10)).isoformat()
    read = (await api.get("/v1/coach/availability", headers=coach_headers, params={"from": day, "to": day})).json()
    starts = time_.zoned_to_utc(day, "10:00", read["timezone"])
    short = free_ref(starts, starts + datetime.timedelta(minutes=60))
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": short, "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 409, asked.text[:400]
    assert asked.json()["error"]["details"]["reason"] == "time_unavailable"


async def test_sixty_minutes_into_ninety_stays_sixty(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, headers, session_id, booking_id = await _booked_private(api, 60)
    await _slot(api, teacher, coach_headers, 10, "10:00", "11:30", 90)
    [before] = await db.db.query("SELECT price_cents FROM bookings WHERE id = $1", [booking_id])
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    free = [t for t in targets["times"] if t["sessionId"] == ""]
    assert free, "a 60-minute lesson fits the 90-minute gap"
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": free[0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    yes = await api.post(f"/v1/coach/move-requests/{change_id}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "yes"})
    assert yes.status_code == 200, yes.text[:400]
    [moved] = await db.db.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [session_id])
    assert (moved["ends_at"] - moved["starts_at"]).total_seconds() == 60 * 60
    [after] = await db.db.query("SELECT price_cents FROM bookings WHERE id = $1", [booking_id])
    assert after["price_cents"] == before["price_cents"]


async def test_rest_of_gap_stays_free(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, headers, session_id, booking_id = await _booked_private(api, 60)
    await _slot(api, teacher, coach_headers, 10, "10:00", "11:30", 90)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    free = [t for t in targets["times"] if t["sessionId"] == ""]
    assert free, "the lesson fits the gap"
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": free[0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    yes = await api.post(f"/v1/coach/move-requests/{change_id}/answer", headers=keyed(coach_headers), json={"version": coach_card["version"], "choice": "yes"})
    assert yes.status_code == 200, yes.text[:400]
    [moved] = await db.db.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [session_id])
    assert (moved["ends_at"] - moved["starts_at"]).total_seconds() == 60 * 60
    await db.db.query("UPDATE providers SET private_minutes = 30 WHERE id = $1", [teacher["providerId"]])
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = (SELECT booked_by_user_id FROM bookings WHERE id = $1)", [booking_id])
    [other] = await db.db.query(
        "SELECT id FROM sessions WHERE provider_id = (SELECT provider_id FROM sessions WHERE id = $1) AND id <> $1 ORDER BY starts_at LIMIT 1", [session_id]
    )
    await db.db.query("UPDATE sessions SET ends_at = starts_at + interval '30 minutes' WHERE id = $1", [other["id"]])
    short = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": other["id"], "playerIds": [player["id"]], "method": "card"})
    assert short.status_code == 201, short.text[:300]
    await _pay(api, headers, short.json()["booking"]["id"])
    again = (await api.get(f"/v1/bookings/{short.json()['booking']['id']}/move-targets", headers=headers)).json()
    rest = [t for t in again["times"] if t["sessionId"] == ""]
    assert rest, "the rest of the gap stays free"
    from datetime import datetime

    assert any(datetime.fromisoformat(t["startsAt"]) == moved["ends_at"] for t in rest), [t["timeText"] for t in rest]


async def test_second_open_request_is_refused_with_the_open_card(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    first_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    preview2 = await _preview(api, coach_headers, session_id)
    again = await _ask(api, coach_headers, session_id, preview2)
    assert again.status_code == 409, again.text[:400]
    assert again.json()["error"]["details"]["reason"] == "request_open"
    assert again.json()["error"]["details"]["card"]["changeId"] == first_id
    superseded = await _ask(api, coach_headers, session_id, preview2, supersedes=first_id)
    assert superseded.status_code == 201, superseded.text[:400]


async def test_family_ask_refused_while_coach_ask_open(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, headers, session_id, _, booking_id, _ = await _solo(api)
    preview = await _preview(api, coach_headers, session_id)
    first_id = (await _ask(api, coach_headers, session_id, preview, ifDeclined="keep")).json()["card"]["changeId"]
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=headers)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(headers),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 409, asked.text[:400]
    assert asked.json()["error"]["details"]["card"]["changeId"] == first_id


async def test_expired_open_request_no_longer_blocks(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _, _, _ = await _paid_class(api)
    preview = await _preview(api, coach_headers, session_id)
    first_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '1 minute' WHERE id = $1", [first_id])
    preview2 = await _preview(api, coach_headers, session_id)
    again = await _ask(api, coach_headers, session_id, preview2)
    assert again.status_code == 201, again.text[:400]


async def test_family_todo_tap_moves_with_both_calendars(api: httpx.AsyncClient) -> None:
    import datetime

    teacher, coach_headers, headers, session_id, _ = await _booked_private(api, 60)
    await _slot(api, teacher, coach_headers, 2, "10:00", "11:30", 90)
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    day = session["starts_at"].astimezone(ZoneInfo("America/Los_Angeles")).strftime("%Y-%m-%d")
    preview = await _preview(api, coach_headers, session_id, "10:00")
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "10:00"}, "version": preview["version"], "reasonKey": "court_availability", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:400]
    todos = (await api.get("/v1/todo", headers=headers)).json()
    [item] = [i for i in todos["cards"] if i["kind"] == "move_request"]
    [accept] = [a for a in item["actions"] if a["key"] == "accept"]
    answered = await api.post(accept["request"]["path"], headers=keyed(headers), json=accept["request"]["body"])
    assert answered.status_code == 200, answered.text[:400]
    assert [ref["sessionId"] for ref in answered.json()["movedDates"]] == [session_id]
    [moved] = await db.db.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [session_id])
    assert (moved["ends_at"] - moved["starts_at"]).total_seconds() == 60 * 60
    coach_items = await _calendar(api, coach_headers, day)
    mine_items = await _calendar(api, headers, day)
    for items in (coach_items, mine_items):
        [row] = [i for i in items if (i.get("link") or {}).get("sessionId") == session_id]
        assert (datetime.datetime.fromisoformat(row["endsAt"]), datetime.datetime.fromisoformat(row["startsAt"])) == (
            moved["ends_at"],
            moved["starts_at"],
        )
    _ = datetime
