import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _coach(api: httpx.AsyncClient, database: db.Db, window: int, fee_pct: int) -> tuple[dict[str, str], str]:
    headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    assert connected.is_success, connected.text[:200]
    provider = connected.text.split("id=")[1].split('"')[0]
    linked = await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    assert linked.is_success, linked.text[:200]
    await database.query(
        "UPDATE providers SET safety_status = 'verified', cancel_window_hours = $2, late_cancel_fee_pct = $3,"
        " venmo_handle = 'alex-tennis', zelle_contact = 'alex@example.com' WHERE id = $1",
        [provider, window, fee_pct],
    )
    return headers, provider


async def _offering(api: httpx.AsyncClient, coach_headers: dict[str, str], kind: str = "group", price: int = 9000) -> str:
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code == 201, court.text[:200]
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": kind,
            "title": "Clinic",
            "audience": "all",
            "capacity": 8 if kind == "group" else 1,
            "priceCents": price,
            "methods": ["card", "venmo", "zelle", "cash"],
            "acceptsCredits": True,
            "courtId": court.json()["id"],
            "startDate": world.in_days(2),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    return offered.json()["offering"]["id"]


async def _mom_with_kids(api: httpx.AsyncClient, kids: int) -> tuple[dict[str, str], list[str]]:
    headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    ids = []
    for n in range(kids):
        created = await api.post(
            "/v1/players",
            headers=keyed(headers),
            json={"displayName": f"Kid{n} Chen", "birthYear": 2016, "gender": "female", "guardianConsent": True, "level": {"tier": "red_ball"}},
        )
        assert created.is_success, created.text[:300]
        ids.append(created.json()["id"])
    return headers, ids


async def _pay_card(api: httpx.AsyncClient, headers: dict[str, str], booking_id: str) -> None:
    checkout = await api.post(f"/v1/bookings/{booking_id}/checkout", headers=keyed(headers), json={})
    assert checkout.status_code == 200, checkout.text[:300]
    payment = checkout.json()["checkoutUrl"].split("id=")[1].split("&")[0]
    paid = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert paid.is_success, paid.text[:200]


async def _roster_texts(api: httpx.AsyncClient, coach_headers: dict[str, str], session_id: str) -> dict[str, dict]:
    roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach_headers)
    assert roster.status_code == 200, roster.text[:200]
    return {e["playerName"]: e for e in roster.json()["items"]}


async def test_coach_reads_what_each_cancel_meant_in_time(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api, database, 24, 50)
    offering_id = await _offering(api, coach_headers)
    [session_row] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    session_id = session_row["id"]
    mom_headers, kids = await _mom_with_kids(api, 5)
    booked = []
    for kid, method in zip(kids, ["cash", "card", "zelle", "venmo", "card"], strict=True):
        made = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": [kid], "method": method})
        assert made.status_code == 201, made.text[:300]
        booked.append(made.json()["booking"]["id"])
    await _pay_card(api, mom_headers, booked[1])
    paid = await api.post(f"/v1/coach/bookings/{booked[2]}/mark-paid", headers=keyed(coach_headers), json={"method": "zelle"})
    assert paid.status_code == 200, paid.text[:300]
    sent = await api.post(f"/v1/bookings/{booked[3]}/mark-sent", headers=keyed(mom_headers), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    for booking_id in booked:
        gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mom_headers), json={"reasonKey": "sick"})
        assert gone.status_code == 200, gone.text[:300]
        assert gone.json()["booking"]["status"] == "cancelled", gone.text[:300]
    rows = await _roster_texts(api, coach_headers, session_id)
    assert rows["Kid0 Chen"]["cancelMoneyText"] == "Nothing is owed."
    assert rows["Kid1 Chen"]["cancelMoneyText"] == "Maya gets $93 back on the card. $90 comes out of your money."
    assert rows["Kid2 Chen"]["cancelMoneyText"] == "Maya gets $90 back by Zelle. Record it in Money when you send it."
    assert rows["Kid3 Chen"]["cancelMoneyText"] == "If Maya already sent the $90, send it back."
    assert rows["Kid4 Chen"]["cancelMoneyText"] == "Nothing was paid."


async def test_coach_reads_what_each_cancel_meant_late(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api, database, 72, 50)
    offering_id = await _offering(api, coach_headers)
    [session_row] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    session_id = session_row["id"]
    mom_headers, kids = await _mom_with_kids(api, 5)
    booked = []
    for kid, method in zip(kids, ["cash", "card", "zelle", "venmo", "card"], strict=True):
        made = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": [kid], "method": method})
        assert made.status_code == 201, made.text[:300]
        booked.append(made.json()["booking"]["id"])
    await _pay_card(api, mom_headers, booked[1])
    paid = await api.post(f"/v1/coach/bookings/{booked[2]}/mark-paid", headers=keyed(coach_headers), json={"method": "zelle"})
    assert paid.status_code == 200, paid.text[:300]
    sent = await api.post(f"/v1/bookings/{booked[3]}/mark-sent", headers=keyed(mom_headers), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    await database.query("UPDATE bookings SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [booked[4]])
    for booking_id in booked:
        gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mom_headers), json={"reasonKey": "sick"})
        assert gone.status_code == 200, gone.text[:300]
        assert gone.json()["booking"]["status"] == "late_cancelled", gone.text[:300]
    rows = await _roster_texts(api, coach_headers, session_id)
    assert rows["Kid0 Chen"]["cancelMoneyText"] == "It was late, so Maya pays $45."
    assert rows["Kid1 Chen"]["cancelMoneyText"] == "You keep the $45 late fee. Maya gets $45 back on the card. $45 comes out of your money."
    assert rows["Kid2 Chen"]["cancelMoneyText"] == "You keep the $45 late fee. Maya gets $45 back by Zelle. Record it in Money when you send it."
    assert rows["Kid3 Chen"]["cancelMoneyText"] == "Late fee $45. If the $90 arrived, keep $45 and send $45 back."
    assert rows["Kid4 Chen"]["cancelMoneyText"] == "It was late, so Maya pays $45."


async def test_nothing_late_fee_cancels_in_time_for_prepaid_and_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api, database, 72, 0)
    pack = await api.post(
        "/v1/coach/packages", headers=keyed(coach_headers), json={"name": "Group ten", "credits": 10, "priceCents": 80000, "kinds": ["group"]}
    )
    assert pack.status_code == 201, pack.text[:300]
    offering_id = await _offering(api, coach_headers)
    [session_row] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    session_id = session_row["id"]
    mom_headers, kids = await _mom_with_kids(api, 2)
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers=keyed(mom_headers), json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    [mine] = (await api.get("/v1/package-purchases", headers=mom_headers)).json()["items"]
    paid_pack = await api.post(f"/v1/coach/package-purchases/{mine['id']}/mark-paid", headers=keyed(coach_headers), json={})
    assert paid_pack.json()["purchase"]["status"] == "active"
    credit = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": [kids[0]], "useCredit": True})
    assert credit.status_code == 201, credit.text[:300]
    assert credit.json()["booking"]["paymentStatus"] == "credit"
    card = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": [kids[1]], "method": "card"})
    assert card.status_code == 201, card.text[:300]
    await _pay_card(api, mom_headers, card.json()["booking"]["id"])
    for booking_id in (credit.json()["booking"]["id"], card.json()["booking"]["id"]):
        gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mom_headers), json={"reasonKey": "sick"})
        assert gone.status_code == 200, gone.text[:300]
        assert gone.json()["booking"]["status"] == "cancelled", gone.text[:300]
    rows = await _roster_texts(api, coach_headers, session_id)
    assert rows["Kid0 Chen"]["cancelMoneyText"] == "The prepaid lesson went back."
    assert rows["Kid1 Chen"]["cancelMoneyText"] == "Maya gets $93 back on the card. $90 comes out of your money."


async def test_late_prepaid_cancel_marks_the_lesson_used(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api, database, 72, 50)
    pack = await api.post(
        "/v1/coach/packages", headers=keyed(coach_headers), json={"name": "Group ten", "credits": 10, "priceCents": 80000, "kinds": ["group"]}
    )
    assert pack.status_code == 201, pack.text[:300]
    offering_id = await _offering(api, coach_headers)
    [session_row] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    session_id = session_row["id"]
    mom_headers, kids = await _mom_with_kids(api, 1)
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers=keyed(mom_headers), json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    [mine] = (await api.get("/v1/package-purchases", headers=mom_headers)).json()["items"]
    paid_pack = await api.post(f"/v1/coach/package-purchases/{mine['id']}/mark-paid", headers=keyed(coach_headers), json={})
    assert paid_pack.json()["purchase"]["status"] == "active"
    credit = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": [kids[0]], "useCredit": True})
    assert credit.status_code == 201, credit.text[:300]
    gone = await api.post(f"/v1/bookings/{credit.json()['booking']['id']}/cancel", headers=keyed(mom_headers), json={"reasonKey": "sick"})
    assert gone.status_code == 200, gone.text[:300]
    assert gone.json()["booking"]["status"] == "late_cancelled", gone.text[:300]
    rows = await _roster_texts(api, coach_headers, session_id)
    assert rows["Kid0 Chen"]["cancelMoneyText"] == "The prepaid lesson was used."


async def test_cancelling_one_child_comes_off_the_open_bill(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api, database, 24, 50)
    offering_id = await _offering(api, coach_headers)
    [session_row] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    session_id = session_row["id"]
    mom_headers, kids = await _mom_with_kids(api, 2)
    made = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": kids, "method": "card"})
    assert made.status_code == 201, made.text[:300]
    by_player = {b["playerId"]: b for b in made.json()["bookings"]}
    gone = await api.post(f"/v1/bookings/{by_player[kids[0]]['id']}/cancel", headers=keyed(mom_headers), json={"reasonKey": "sick"})
    assert gone.status_code == 200, gone.text[:300]
    rows = await _roster_texts(api, coach_headers, session_id)
    assert rows["Kid0 Chen"]["cancelMoneyText"] == "$92.69 came off Maya’s open bill."
    [frozen] = await database.query("SELECT cancel_bill_drop_cents AS drop FROM bookings WHERE player_name = 'Kid0 Chen'")
    assert frozen["drop"] == 9269


async def test_full_late_fee_keeps_everything(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api, database, 72, 100)
    offering_id = await _offering(api, coach_headers)
    [session_row] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    session_id = session_row["id"]
    mom_headers, kids = await _mom_with_kids(api, 2)
    sent_booking = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": [kids[0]], "method": "venmo"})
    assert sent_booking.status_code == 201, sent_booking.text[:300]
    card_booking = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": [kids[1]], "method": "card"})
    assert card_booking.status_code == 201, card_booking.text[:300]
    await _pay_card(api, mom_headers, card_booking.json()["booking"]["id"])
    sent = await api.post(f"/v1/bookings/{sent_booking.json()['booking']['id']}/mark-sent", headers=keyed(mom_headers), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    for booking_id in (sent_booking.json()["booking"]["id"], card_booking.json()["booking"]["id"]):
        gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mom_headers), json={"reasonKey": "sick"})
        assert gone.status_code == 200, gone.text[:300]
        assert gone.json()["booking"]["status"] == "late_cancelled", gone.text[:300]
    rows = await _roster_texts(api, coach_headers, session_id)
    assert rows["Kid0 Chen"]["cancelMoneyText"] == "Late fee $90. If the $90 arrived, keep it."
    assert rows["Kid1 Chen"]["cancelMoneyText"] == "You keep the $90 late fee."


async def test_cancelled_private_shows_its_money_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api, database, 24, 50)
    offering_id = await _offering(api, coach_headers, kind="private")
    [session_row] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    session_id = session_row["id"]
    mom_headers, _ = await _mom_with_kids(api, 0)
    [mom] = (await api.get("/v1/players", headers=mom_headers)).json()["items"]
    made = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": [mom["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    gone = await api.post(f"/v1/bookings/{made.json()['booking']['id']}/cancel", headers=keyed(mom_headers), json={"reasonKey": "sick"})
    assert gone.status_code == 200, gone.text[:300]
    rows = await _roster_texts(api, coach_headers, session_id)
    assert rows["Maya Chen"]["cancelMoneyText"] == "Nothing is owed."
