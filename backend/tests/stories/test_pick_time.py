import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _times(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_pick1', charges_enabled = true, payouts_enabled = true WHERE id = $1", [coach["providerId"]]
    )
    solo = {"kind": "private", "capacity": 1, "methods": ["card", "venmo"], "cardTiming": "at_booking", "priceCents": 4000}
    mine = await world.lesson(coach, title="Thursday Private", startDate=world.in_days(5), startTime="17:00", **solo)
    others = [
        await world.lesson(coach, title=t, startDate=world.in_days(d), startTime=at, **solo)
        for t, d, at in [("Friday Private", 6, "18:00"), ("Saturday Private", 7, "18:00"), ("Sunday Private", 8, "18:00")]
    ]
    main_offering = mine["offering"]["id"]
    main_session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [main_offering]))[0]["id"]
    other_sessions = []
    for o in others:
        [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [o["offering"]["id"]])
        await db.db.query("UPDATE sessions SET offering_id = $2 WHERE id = $1", [row["id"], main_offering])
        other_sessions.append(row["id"])
    pricier = await world.lesson(
        coach,
        title="Pro Private",
        startDate=world.in_days(6),
        startTime="19:00",
        priceCents=5000,
        kind="private",
        capacity=1,
        methods=["card", "venmo"],
        cardTiming="at_booking",
    )
    pricier_session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [pricier["offering"]["id"]]))[0]["id"]
    group = await world.lesson(
        coach,
        kind="group",
        title="Friday Clinic",
        capacity=4,
        methods=["card", "venmo"],
        cardTiming="at_booking",
        priceCents=4000,
        startDate=world.in_days(6),
        startTime="18:00",
    )
    group_session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]["id"]
    maya = await world.player("Maya Pick")
    sam = await world.player("Sam Pick")
    for person in (maya, sam):
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [person["userId"]])
    maya_done = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": main_session, "method": "card"})
    assert maya_done.status_code == 201, maya_done.text[:200]
    maya_booking = maya_done.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'paid' WHERE id = $1", [maya_booking])
    sam_done = await api.post("/v1/bookings", headers=await on_the_phone(sam), json={"sessionId": other_sessions[2], "method": "venmo"})
    sam_booking = sam_done.json()["booking"]["id"]
    return {
        "coach": coach,
        "maya": maya,
        "sam": sam,
        "main": main_session,
        "others": other_sessions,
        "pricier": pricier_session,
        "group": group_session,
        "mayaBooking": maya_booking,
        "samBooking": sam_booking,
    }


async def _targets(api: httpx.AsyncClient, person, booking_id: str) -> dict:
    found = await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=await on_the_phone(person))
    assert found.status_code == 200, found.text[:200]
    return found.json()


async def test_move_lists_same_offering_same_price(api: httpx.AsyncClient) -> None:
    r = await _times(api)
    targets = await _targets(api, r["maya"], r["mayaBooking"])
    assert (targets["allowed"], targets["reason"]) == (True, None)
    assert targets["deadlineText"].startswith("You can switch until ")
    assert [(t["sessionId"], t["priceText"], t["spotsText"]) for t in targets["times"]] == [(r["others"][0], "$40", None), (r["others"][1], "$40", None)]
    assert targets["askCoach"]["label"] == "Message Alex"
    assert targets["askCoach"]["target"] == {"providerId": r["coach"]["providerId"]}
    assert targets["askCoach"]["draft"].startswith("Hi Alex,")


async def test_move_keeps_payment_frees_old_spot(api: httpx.AsyncClient) -> None:
    r = await _times(api)
    before = await db.db.query("SELECT id, amount_cents, refund_requested_cents FROM payments WHERE booking_id = $1 ORDER BY id", [r["mayaBooking"]])
    done = await api.post(
        f"/v1/bookings/{r['mayaBooking']}/move",
        headers={**await on_the_phone(r["maya"]), "Idempotency-Key": "pick-move-01"},
        json={"sessionId": r["others"][0]},
    )
    assert done.status_code == 200, done.text[:200]
    assert done.json()["message"].startswith("Moved to ")
    assert "Alex has been told." in done.json()["message"]
    assert await db.db.query("SELECT session_id AS s, status, payment_status AS p FROM bookings WHERE id = $1", [r["mayaBooking"]]) == [
        {"s": r["others"][0], "status": "confirmed", "p": "paid"}
    ]
    assert await db.db.query("SELECT id, amount_cents, refund_requested_cents FROM payments WHERE booking_id = $1 ORDER BY id", [r["mayaBooking"]]) == before
    assert await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'", [r["main"]]) == [{"n": 0}]
    assert len(await db.db.query("SELECT id FROM notifications WHERE user_id = $1 AND kind = 'booking.moved_by_player'", [r["coach"]["userId"]])) == 1
    wrong = await api.post(
        f"/v1/bookings/{r['mayaBooking']}/move", headers={**await on_the_phone(r["maya"]), "Idempotency-Key": "pick-move-02"}, json={"sessionId": r["pricier"]}
    )
    assert refusal(wrong)[2] == "wrong_class"


async def test_venmo_sent_counts_towards_new_time(api: httpx.AsyncClient) -> None:
    r = await _times(api)
    sent = await api.post(
        f"/v1/bookings/{r['samBooking']}/mark-sent", headers={**await on_the_phone(r["sam"]), "Idempotency-Key": "pick-sent-01"}, json={"method": "venmo"}
    )
    assert sent.status_code == 200, sent.text[:200]
    done = await api.post(
        f"/v1/bookings/{r['samBooking']}/move", headers={**await on_the_phone(r["sam"]), "Idempotency-Key": "pick-move-03"}, json={"sessionId": r["others"][0]}
    )
    assert done.status_code == 200, done.text[:200]
    assert await db.db.query("SELECT session_id AS s, sent_at IS NOT NULL AS sent, sent_method AS method FROM bookings WHERE id = $1", [r["samBooking"]]) == [
        {"s": r["others"][0], "sent": True, "method": "venmo"}
    ]


async def test_no_switch_past_deadline(api: httpx.AsyncClient) -> None:
    r = await _times(api)
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1", [r["main"]])
    targets = await _targets(api, r["maya"], r["mayaBooking"])
    assert (targets["allowed"], targets["times"]) == (False, [])
    assert targets["askCoach"]["label"] == "Message Alex"
    late = await api.post(
        f"/v1/bookings/{r['mayaBooking']}/move",
        headers={**await on_the_phone(r["maya"]), "Idempotency-Key": "pick-move-04"},
        json={"sessionId": r["others"][0]},
    )
    assert refusal(late) == (409, "conflict", "past_deadline")
    coach_targets = await api.get(f"/v1/bookings/{r['mayaBooking']}/move-targets", headers=await on_the_phone(r["coach"]))
    assert coach_targets.status_code == 403
