from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _book(api: httpx.AsyncClient, payer: dict, session_id: str, **wish: object) -> dict:
    made = await api.post("/v1/bookings", headers=_new(await on_the_phone(payer)), json={"sessionId": session_id, **wish})
    assert made.status_code == 201, made.text[:200]
    return made.json()["booking"]


async def _cash_booking(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    teacher = await world.coach()
    payer = await world.player()
    lesson = await world.lesson(teacher, priceCents=500, methods=["cash"])
    booking = await _book(api, payer, await _session_id(lesson["offering"]["id"]), method="cash")
    return teacher, booking["id"], await _session_id(lesson["offering"]["id"])


async def test_coach_takes_cash(api: httpx.AsyncClient) -> None:
    teacher, booking_id, _ = await _cash_booking(api)
    payer = await world.player("Ruth Hall")
    coach = await on_the_phone(teacher)
    base = f"/v1/coach/bookings/{booking_id}"
    sent = await api.post("/v1/bookings/999/mark-sent", headers=_new(await on_the_phone(payer)), json={"method": "venmo"})
    assert (sent.status_code, sent.json()["error"]["code"]) == (404, "not_found")
    paid = await api.post(f"{base}/mark-paid", headers=_new(coach), json={"method": "cash"})
    assert (paid.status_code, paid.json()["paymentStatus"]) == (200, "paid_external")
    undone = await api.post(f"{base}/undo-mark-paid", headers=_new(coach), json={})
    assert (undone.status_code, undone.json()["paymentStatus"]) == (200, "due")
    again = await api.post(f"{base}/mark-paid", headers=_new(coach), json={})
    assert again.status_code == 200
    fixed = await api.post(f"{base}/change-paid", headers=_new(coach), json={"method": "cash"})
    assert (fixed.status_code, bool(fixed.json()["message"])) == (200, True)
    not_paid = await api.post(f"{base}/mark-not-paid", headers=_new(coach), json={})
    assert (not_paid.status_code, not_paid.json()["paymentStatus"]) == (200, "due")
    waived = await api.post(f"{base}/waive-fee", headers=_new(coach), json={})
    assert waived.status_code == 200


async def test_coach_handles_requests(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    lesson = await world.lesson(teacher, levelTiers=["advanced"])
    sid = await _session_id(lesson["offering"]["id"])
    first = await _book(api, await world.player("Uma Rao"), sid)
    assert first["status"] == "requested"
    coach = await on_the_phone(teacher)
    declined = await api.post(f"/v1/coach/bookings/{first['id']}/decline", headers=_new(coach), json={})
    assert (declined.status_code, declined.json()["status"]) == (200, "declined")
    second = await _book(api, await world.player("Pia Rao"), sid)
    approved = await api.post(f"/v1/coach/bookings/{second['id']}/approve", headers=_new(coach), json={})
    assert (approved.status_code, approved.json()["outcome"]) == (200, "confirmed")
    admitted = await api.post(f"/v1/coach/bookings/{second['id']}/admit", headers=_new(coach), json={})
    assert admitted.status_code == 409


async def test_coach_runs_sessions(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    payer = await world.player()
    lesson = await world.lesson(teacher)
    sid = await _session_id(lesson["offering"]["id"])
    made = await _book(api, payer, sid)
    coach = await on_the_phone(teacher)
    roster = await api.get(f"/v1/coach/sessions/{sid}/roster", headers=coach)
    assert [row["bookingId"] for row in roster.json()["items"]] == [made["id"]]
    live = await world.lesson(teacher, startDate=world.in_days(3), startTime="12:00")
    live_sid = await _session_id(live["offering"]["id"])
    live_made = await _book(api, await world.player("Lee Fox"), live_sid)
    live_second = await _book(api, await world.player("Kim Fox"), live_sid)
    assert live_second["status"] == "confirmed"
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1", [live_sid])
    present = await api.put(f"/v1/coach/bookings/{live_made['id']}/attendance", headers=coach, json={"outcome": "attended"})
    assert (present.status_code, present.json()["status"]) == (200, "attended")
    everyone = await api.post(f"/v1/coach/sessions/{live_sid}/everyone-came", headers=_new(coach), json={})
    assert (everyone.status_code, everyone.json()["marked"]) == (200, 1)
    invite = await api.post(f"/v1/coach/sessions/{sid}/phone-invites", headers=_new(coach), json={"phone": "+12025550143"})
    assert invite.status_code == 201, invite.text[:300]
    assert invite.json()["seriesScoped"] is False
    gone = await api.post(f"/v1/coach/sessions/{sid}/cancel", headers=_new(coach), json={"reason": "Rain"})
    assert (gone.status_code, gone.json()["cancelled"]) == (200, 1)
    preview = await api.get(f"/v1/coach/days/{world.in_days(2)}/cancel-lessons-preview", headers=_new(coach))
    assert preview.is_success, preview.text[:300]
    day = await api.post(f"/v1/coach/days/{world.in_days(2)}/cancel-lessons", headers=_new(coach), json={"version": preview.json()["version"]})
    assert day.json()["message"]


async def test_who_may_not(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    player = await on_the_phone(await world.player())
    assert (await api.get("/v1/coach/sessions/x/roster")).status_code == 401
    assert (await api.get("/v1/coach/sessions/x/roster", headers=player)).status_code == 403
    assert (await api.post("/v1/coach/bookings/x/approve", headers=_new(player), json={})).status_code == 403
    other = await on_the_phone(await world.coach("Sam Lee"))
    refused = await api.post("/v1/coach/bookings/x/approve", headers=_new(other), json={})
    assert (refused.status_code, refused.json()["error"]["code"]) == (404, "not_found")
    assert refusal(await api.post("/v1/coach/bookings/x/mark-paid", headers=_new(coach), json={"method": "bitcoin"}))[1] == "invalid_input"


async def test_coach_reads_session_attendance(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    lesson = await world.lesson(teacher)
    sid = await _session_id(lesson["offering"]["id"])
    payer = await world.player("Rosa Diaz")
    made = await _book(api, payer, sid)
    await db.db.query(
        "UPDATE bookings SET price_cents = 3000, payment_status = 'due', pay_method = 'venmo', card_timing = NULL, no_show_fee_pct = 0 WHERE id = $1",
        [made["id"]],
    )
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1", [sid])
    coach = await on_the_phone(teacher)
    seen = await api.get(f"/v1/coach/sessions/{sid}/attendance", headers=coach)
    assert seen.status_code == 200
    body = seen.json()
    assert body["version"] != ""
    [player] = body["players"]
    assert (player["came"], player["ifAbsent"]["text"]) == (None, "$30 comes off Rosa’s bill.")
    family = await api.get(f"/v1/coach/sessions/{sid}/attendance", headers=_new(await on_the_phone(payer)))
    assert family.status_code != 200


async def test_coach_approves_without_a_body(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    lesson = await world.lesson(teacher, levelTiers=["advanced"])
    sid = await _session_id(lesson["offering"]["id"])
    asked = await _book(api, await world.player("Nia Rao"), sid)
    assert asked["status"] == "requested"
    approved = await api.post(f"/v1/coach/bookings/{asked['id']}/approve", headers=_new(await on_the_phone(teacher)))
    assert (approved.status_code, approved.json()["outcome"]) == (200, "confirmed")
