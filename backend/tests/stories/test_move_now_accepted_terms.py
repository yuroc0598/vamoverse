import re
from datetime import timedelta
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict, dict[str, str]]:
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]]
    )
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


async def _second_family(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], str]:
    parent = await world.player("Sam Lee")
    junior = await world.junior(parent, "Mia Lee", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    return parent, await on_the_phone(parent), junior["id"]


async def _session_ids(offering_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    return [row["id"] for row in rows]


async def _book(api: httpx.AsyncClient, mine: dict[str, str], session_id: str, player_id: str, method: str) -> str:
    made = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session_id, "playerIds": [player_id], "method": method})
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]["id"]


async def _mark_paid(api: httpx.AsyncClient, coach_headers: dict[str, str], booking_id: str, method: str = "cash") -> None:
    paid = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=keyed(coach_headers), json={"method": method})
    assert paid.status_code == 200, paid.text[:300]


async def _preview(api: httpx.AsyncClient, coach_headers: dict[str, str], session_id: str, start_time: str = "19:00") -> dict:
    glimpse = await api.post("/v1/coach/move-preview", headers=coach_headers, json={"wish": {"sessionId": session_id, "startTime": start_time}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    return glimpse.json()


async def _ask(api: httpx.AsyncClient, coach_headers: dict[str, str], session_id: str, preview: dict) -> httpx.Response:
    return await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "19:00"}, "version": preview["version"], "reasonKey": "court_availability"},
    )


async def _move_now(api: httpx.AsyncClient, coach_headers: dict[str, str], session_id: str, preview: dict) -> httpx.Response:
    return await api.post(
        "/v1/coach/move-now",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "19:00"}, "version": preview["version"], "reasonKey": "court_availability"},
    )


async def _answer(api: httpx.AsyncClient, mine: dict[str, str], change_id: str, items: list[dict[str, str]]) -> httpx.Response:
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    return await api.post(f"/v1/move-requests/{change_id}/answers", headers=keyed(mine), json={"version": seen["version"], "answers": items})


async def _now_on_request(api: httpx.AsyncClient, coach_headers: dict[str, str], change_id: str, seen_answered: int) -> httpx.Response:
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    return await api.post(
        f"/v1/coach/move-requests/{change_id}/move-now",
        headers=keyed(coach_headers),
        json={"version": coach_card["version"], "seenAnswered": seen_answered},
    )


async def _rule(api: httpx.AsyncClient, mine: dict[str, str], booking_id: str) -> str:
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert detail["cancelTerms"] is not None
    return detail["cancelTerms"]["rule"]


async def _cancel(api: httpx.AsyncClient, mine: dict[str, str], booking_id: str) -> httpx.Response:
    return await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mine), json={})


async def _refunds(booking_id: str) -> list[int]:
    rows = await db.db.query("SELECT amount_cents AS amount FROM refunds_due WHERE booking_id = $1 ORDER BY amount_cents", [booking_id])
    return [row["amount"] for row in rows]


async def _moved_flag(session_id: str, player_id: str) -> bool:
    [row] = await db.db.query("SELECT moved_by_coach FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, player_id])
    return row["moved_by_coach"]


async def _class(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], str]:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(
        teacher, kind="group", capacity=6, priceCents=5500, methods=["card", "cash"], audience="juniors", startTime="18:00", cardTiming="day_before"
    )
    return teacher, coach_headers, (await _session_ids(lesson["offering"]["id"]))[0]


async def _checkout_due(api: httpx.AsyncClient, mine: dict[str, str], booking_id: str) -> None:
    checkout = await api.post(f"/v1/bookings/{booking_id}/checkout", headers=keyed(mine), json={"answer": "ok"})
    assert checkout.status_code == 200, checkout.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:300]


async def test_accepted_keeps_own_terms_after_move_now(api: httpx.AsyncClient) -> None:
    _, coach_headers, session_id = await _class(api)
    _, mine, noah_id, leo_id = await _family(api)
    noah_bid = await _book(api, mine, session_id, noah_id, "cash")
    leo_bid = await _book(api, mine, session_id, leo_id, "cash")
    await _mark_paid(api, coach_headers, noah_bid)
    await _mark_paid(api, coach_headers, leo_bid)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    answered = await _answer(api, mine, change_id, [{"playerId": noah_id, "choice": "yes"}])
    assert answered.status_code == 200, answered.text[:400]
    now = await _now_on_request(api, coach_headers, change_id, 1)
    assert now.status_code == 200, now.text[:400]
    assert (now.json()["card"]["state"], now.json()["card"]["appliedBy"]) == ("applied", "move_now")
    assert await _moved_flag(session_id, noah_id) is False
    assert await _moved_flag(session_id, leo_id) is True
    assert (await _rule(api, mine, noah_bid)).startswith("Free to cancel until ")
    assert await _rule(api, mine, leo_bid) == "Alex moved this lesson, so cancelling is free."
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
    by_player = {p["playerId"]: p for p in seen["players"]}
    assert (by_player[noah_id]["answer"], by_player[noah_id]["allowed"]) == ("yes", [])
    assert by_player[leo_id]["answer"] == "told"
    gone = await _cancel(api, mine, noah_bid)
    assert gone.status_code == 200, gone.text[:300]
    assert gone.json()["booking"]["status"] == "cancelled"
    assert await _refunds(noah_bid) == [5500]


async def test_accepted_past_cutoff_pays_late_fee_and_card_charges(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, session_id = await _class(api)
    _, mine, noah_id, leo_id = await _family(api)
    sam, sam_mine, mia_id = await _second_family(api)
    noah_bid = await _book(api, mine, session_id, noah_id, "cash")
    await _mark_paid(api, coach_headers, noah_bid)
    mia_bid = await _book(api, sam_mine, session_id, mia_id, "card")
    await _checkout_due(api, sam_mine, mia_bid)
    leo_bid = await _book(api, mine, session_id, leo_id, "cash")
    await _mark_paid(api, coach_headers, leo_bid)
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    pid = f"pay_{uuid4().hex}"
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key, charge_at)"
        " VALUES ($1, $2, $3, 'booking', $4, 5500, 'off_session', 'pending', 'dev', $1, $5)",
        [pid, teacher["providerId"], sam["userId"], mia_bid, session["starts_at"] - timedelta(hours=24)],
    )
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    assert (await _answer(api, mine, change_id, [{"playerId": noah_id, "choice": "yes"}])).status_code == 200
    assert (await _answer(api, sam_mine, change_id, [{"playerId": mia_id, "choice": "yes"}])).status_code == 200
    now = await _now_on_request(api, coach_headers, change_id, 2)
    assert now.status_code == 200, now.text[:400]
    [moved] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    [pay] = await db.db.query("SELECT charge_at, status FROM payments WHERE id = $1", [pid])
    assert (pay["status"], pay["charge_at"]) == ("pending", moved["starts_at"] - timedelta(hours=24))
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '2 hours' WHERE id = $1", [session_id])
    assert "can’t be cancelled for free" in await _rule(api, mine, noah_bid)
    assert "can’t be cancelled for free" in await _rule(api, sam_mine, mia_bid)
    gone = await _cancel(api, mine, noah_bid)
    assert gone.status_code == 200, gone.text[:300]
    assert gone.json()["booking"]["status"] == "late_cancelled"
    assert await _refunds(noah_bid) == [2750]


async def test_pending_stays_free_until_start(api: httpx.AsyncClient) -> None:
    _, coach_headers, session_id = await _class(api)
    _, mine, noah_id, leo_id = await _family(api)
    noah_bid = await _book(api, mine, session_id, noah_id, "cash")
    leo_bid = await _book(api, mine, session_id, leo_id, "cash")
    await _mark_paid(api, coach_headers, noah_bid)
    await _mark_paid(api, coach_headers, leo_bid)
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    assert moved.status_code == 200, moved.text[:400]
    assert await _rule(api, mine, noah_bid) == "Alex moved this lesson, so cancelling is free."
    gone = await _cancel(api, mine, noah_bid)
    assert gone.status_code == 200, gone.text[:300]
    assert gone.json()["booking"]["status"] == "cancelled"
    assert await _refunds(noah_bid) == [5500]


async def test_mixed_yes_and_no_leo_stays_normal_mia_comes_off_free(api: httpx.AsyncClient) -> None:
    _, coach_headers, session_id = await _class(api)
    _, mine, noah_id, leo_id = await _family(api)
    _sam, sam_mine, mia_id = await _second_family(api)
    await _book(api, mine, session_id, noah_id, "cash")
    leo_bid = await _book(api, mine, session_id, leo_id, "cash")
    mia_bid = await _book(api, sam_mine, session_id, mia_id, "cash")
    await _mark_paid(api, coach_headers, leo_bid)
    await _mark_paid(api, coach_headers, mia_bid)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    assert (await _answer(api, mine, change_id, [{"playerId": leo_id, "choice": "yes"}])).status_code == 200
    assert (await _answer(api, sam_mine, change_id, [{"playerId": mia_id, "choice": "no"}])).status_code == 200
    now = await _now_on_request(api, coach_headers, change_id, 2)
    assert now.status_code == 200, now.text[:400]
    [mia] = await db.db.query("SELECT status, move_off_change_id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, mia_id])
    assert (mia["status"], mia["move_off_change_id"]) == ("cancelled", change_id)
    assert await _refunds(mia_bid) == [5500]
    assert await _moved_flag(session_id, leo_id) is False
    assert (await _rule(api, mine, leo_bid)).startswith("Free to cancel until ")
    gone = await _cancel(api, mine, leo_bid)
    assert gone.status_code == 200, gone.text[:300]
    assert gone.json()["booking"]["status"] == "cancelled"
    assert await _refunds(leo_bid) == [5500]


async def test_two_children_split_terms_and_sum_adds_up(api: httpx.AsyncClient) -> None:
    _, coach_headers, session_id = await _class(api)
    _, mine, noah_id, leo_id = await _family(api)
    noah_bid = await _book(api, mine, session_id, noah_id, "cash")
    leo_bid = await _book(api, mine, session_id, leo_id, "cash")
    await _mark_paid(api, coach_headers, noah_bid)
    await _mark_paid(api, coach_headers, leo_bid)
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    assert (await _answer(api, mine, change_id, [{"playerId": noah_id, "choice": "yes"}])).status_code == 200
    now = await _now_on_request(api, coach_headers, change_id, 1)
    assert now.status_code == 200, now.text[:400]
    [moved] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert moved["starts_at"] is not None
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '2 hours' WHERE id = $1", [session_id])
    assert "can’t be cancelled for free" in await _rule(api, mine, noah_bid)
    assert await _rule(api, mine, leo_bid) == "Alex moved this lesson, so cancelling is free."
    gone_noah = await _cancel(api, mine, noah_bid)
    assert gone_noah.status_code == 200, gone_noah.text[:300]
    assert gone_noah.json()["booking"]["status"] == "late_cancelled"
    gone_leo = await _cancel(api, mine, leo_bid)
    assert gone_leo.status_code == 200, gone_leo.text[:300]
    assert gone_leo.json()["booking"]["status"] == "cancelled"
    assert await _refunds(noah_bid) == [2750]
    assert await _refunds(leo_bid) == [5500]


async def test_accepting_later_request_ends_protection(api: httpx.AsyncClient) -> None:
    _, coach_headers, session_id = await _class(api)
    _, mine, noah_id, leo_id = await _family(api)
    noah_bid = await _book(api, mine, session_id, noah_id, "cash")
    leo_bid = await _book(api, mine, session_id, leo_id, "cash")
    await _mark_paid(api, coach_headers, noah_bid)
    await _mark_paid(api, coach_headers, leo_bid)
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    assert moved.status_code == 200, moved.text[:400]
    assert await _moved_flag(session_id, noah_id) is True
    later = await _preview(api, coach_headers, session_id, "20:00")
    second = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "20:00"}, "version": later["version"], "reasonKey": "court_availability"},
    )
    assert second.status_code == 201, second.text[:400]
    second_id = second.json()["card"]["changeId"]
    answered = await _answer(api, mine, second_id, [{"playerId": noah_id, "choice": "yes"}, {"playerId": leo_id, "choice": "yes"}])
    assert answered.status_code == 200, answered.text[:400]
    assert (answered.json()["card"]["state"], answered.json()["card"]["appliedBy"]) == ("applied", "answers")
    assert await _moved_flag(session_id, noah_id) is False
    assert await _moved_flag(session_id, leo_id) is False
    assert (await _rule(api, mine, noah_bid)).startswith("Free to cancel until ")
    [moved2] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert moved2["starts_at"] is not None
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '2 hours' WHERE id = $1", [session_id])
    assert "can’t be cancelled for free" in await _rule(api, mine, noah_bid)
    gone = await _cancel(api, mine, noah_bid)
    assert gone.status_code == 200, gone.text[:300]
    assert gone.json()["booking"]["status"] == "late_cancelled"
    assert await _refunds(noah_bid) == [2750]


async def test_second_move_now_keeps_pending_free(api: httpx.AsyncClient) -> None:
    _, coach_headers, session_id = await _class(api)
    _, mine, noah_id, leo_id = await _family(api)
    noah_bid = await _book(api, mine, session_id, noah_id, "cash")
    leo_bid = await _book(api, mine, session_id, leo_id, "cash")
    await _mark_paid(api, coach_headers, noah_bid)
    await _mark_paid(api, coach_headers, leo_bid)
    preview = await _preview(api, coach_headers, session_id)
    moved = await _move_now(api, coach_headers, session_id, preview)
    assert moved.status_code == 200, moved.text[:400]
    later = await _preview(api, coach_headers, session_id, "20:00")
    second = await api.post(
        "/v1/coach/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"sessionId": session_id, "startTime": "20:00"}, "version": later["version"], "reasonKey": "court_availability"},
    )
    assert second.status_code == 201, second.text[:400]
    second_id = second.json()["card"]["changeId"]
    again = await _now_on_request(api, coach_headers, second_id, 0)
    assert again.status_code == 200, again.text[:400]
    assert await _moved_flag(session_id, noah_id) is True
    assert await _rule(api, mine, noah_bid) == "Alex moved this lesson, so cancelling is free."
    gone = await _cancel(api, mine, noah_bid)
    assert gone.status_code == 200, gone.text[:300]
    assert gone.json()["booking"]["status"] == "cancelled"
    assert await _refunds(noah_bid) == [5500]


async def test_second_tap_on_old_card_changes_nothing(api: httpx.AsyncClient) -> None:
    _, coach_headers, session_id = await _class(api)
    _, mine, noah_id, leo_id = await _family(api)
    await _book(api, mine, session_id, noah_id, "cash")
    await _book(api, mine, session_id, leo_id, "cash")
    preview = await _preview(api, coach_headers, session_id)
    change_id = (await _ask(api, coach_headers, session_id, preview)).json()["card"]["changeId"]
    coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach_headers)).json()
    first = await api.post(
        f"/v1/coach/move-requests/{change_id}/move-now",
        headers=keyed(coach_headers),
        json={"version": coach_card["version"], "seenAnswered": 0},
    )
    assert first.status_code == 200, first.text[:400]
    [moved] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    before = await db.db.query("SELECT id, status, moved_by_coach FROM bookings WHERE session_id = $1 ORDER BY id", [session_id])
    second = await api.post(
        f"/v1/coach/move-requests/{change_id}/move-now",
        headers=keyed(coach_headers),
        json={"version": coach_card["version"], "seenAnswered": 0},
    )
    assert refusal(second) == (409, "conflict", "request_ended")
    assert second.json()["error"]["details"]["card"]["state"] == "applied"
    [after] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    assert after["starts_at"] == moved["starts_at"]
    assert await db.db.query("SELECT id, status, moved_by_coach FROM bookings WHERE session_id = $1 ORDER BY id", [session_id]) == before
