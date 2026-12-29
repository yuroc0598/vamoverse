import httpx

from app.core import db as _db
from app.domains.bookings.service.allocation_holds import expire_holds
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _family(api: httpx.AsyncClient) -> dict:
    teacher, coach = await people.coach()
    await _db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    await people.pay_methods(api, coach)
    await people.connect_card(api, teacher)
    dave = await world.player("Dave Kim")
    kids = await people.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    noah, leo = kids[0]["id"], kids[1]["id"]

    async def session(kind: str, start: str, price_cents: int = 4000, methods: list | None = None, credits: bool = True, **changes) -> str:
        made = await world.lesson(
            teacher,
            kind=kind,
            startTime=start,
            audience="juniors",
            capacity=1 if kind == "private" else 4,
            priceCents=price_cents,
            methods=["card", "venmo"] if methods is None else methods,
            cardTiming="at_booking",
            acceptsCredits=credits,
            startDate=world.in_days(4),
            **changes,
        )
        return await people.session_id(made["offering"]["id"])

    return {"teacher": teacher, "coach": coach, "dave": dave, "noah": noah, "leo": leo, "session": session}


async def test_hitting_takes_one_payment_per_hitter_and_group_shares(api: httpx.AsyncClient) -> None:
    f = await _family(api)
    mine = await on_the_phone(f["dave"])
    players = [f["noah"], f["leo"]]
    hitting = await f["session"]("hitting", "10:00")
    group = await f["session"]("group", "13:00")
    slot = await f["session"]("private", "16:00")
    quote = await api.post("/v1/quotes", headers=mine, json={"sessionId": hitting, "playerIds": players, "method": "card"})
    assert quote.json()["totalCents"] == 2 * (4000 + processing_fee_cents(4000))
    made = await api.post("/v1/bookings", headers=mine, json={"sessionId": hitting, "playerIds": players, "method": "card"})
    assert made.status_code == 201, made.text[:300]
    body = made.json()
    assert body["order"] is None
    assert body["checkoutBookingIds"] == [b["id"] for b in body["bookings"]]
    assert [b["orderId"] for b in body["bookings"]] == [None, None]
    await people.pay_checkout(api, body["checkoutUrl"])
    held = await api.get(f"/v1/bookings/{body['bookings'][1]['id']}", headers=mine)
    assert held.json()["booking"]["status"] == "held"
    link = await api.post(f"/v1/bookings/{body['bookings'][1]['id']}/checkout", headers=mine, json={})
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    rows = await _db.db.query(
        "SELECT booking_id, order_id, status, amount_cents FROM payments WHERE booking_id = ANY($1) ORDER BY booking_id", [body["checkoutBookingIds"]]
    )
    assert [(r["booking_id"], r["order_id"], r["status"], r["amount_cents"]) for r in rows] == [
        (bid, None, "succeeded", 4000) for bid in sorted(body["checkoutBookingIds"])
    ]
    shared = await api.post("/v1/bookings", headers=mine, json={"sessionId": group, "playerIds": players, "method": "card"})
    assert shared.status_code == 201, shared.text[:300]
    assert shared.json()["order"] is not None
    assert [b["orderId"] for b in shared.json()["bookings"]] == [shared.json()["order"]["id"]] * 2
    denied = await api.post("/v1/bookings", headers=mine, json={"sessionId": slot, "playerIds": players, "method": "card"})
    assert denied.json()["error"]["details"]["reason"] == "not_enough_spots"


async def test_outside_payments_stay_pending_until_confirmed(api: httpx.AsyncClient) -> None:
    f = await _family(api)
    mine = await on_the_phone(f["dave"])
    first = await api.post(
        "/v1/bookings", headers=mine, json={"sessionId": await f["session"]("private", "10:00"), "playerIds": [f["noah"]], "method": "venmo"}
    )
    second = await api.post(
        "/v1/bookings", headers=mine, json={"sessionId": await f["session"]("private", "12:00"), "playerIds": [f["leo"]], "method": "venmo"}
    )
    first_id, second_id = first.json()["booking"]["id"], second.json()["booking"]["id"]
    assert (await api.post(f"/v1/bookings/{first_id}/mark-sent", headers=mine, json={"method": "venmo"})).status_code == 200
    await _db.db.query("UPDATE bookings SET sent_at = now() - interval '30 days' WHERE id = $1", [first_id])
    await expire_holds(_db.db)
    assert (await api.get(f"/v1/bookings/{first_id}", headers=mine)).json()["orderStatus"]["state"] == "sent"
    assert (await api.get(f"/v1/bookings/{second_id}", headers=mine)).json()["orderStatus"]["state"] == "due"
    paid = await api.post(f"/v1/coach/bookings/{first_id}/mark-paid", headers=f["coach"], json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:300]
    assert (await api.get(f"/v1/bookings/{first_id}", headers=mine)).json()["booking"]["paymentStatus"] == "paid_external"
    assert (await api.get(f"/v1/bookings/{second_id}", headers=mine)).json()["booking"]["paymentStatus"] == "due"


async def _pack(api: httpx.AsyncClient, coach: dict) -> str:
    saved = await api.post(
        "/v1/coach/packages", headers=coach, json={"name": "1 private lesson", "credits": 1, "priceCents": 4000, "durationMinutes": 60, "kinds": ["private"]}
    )
    assert saved.status_code == 201, saved.text[:300]
    return saved.json()["id"]


async def _buy_pack(api: httpx.AsyncClient, dave: dict, pack: str) -> None:
    bought = await api.post(f"/v1/packages/{pack}/purchases", headers=await on_the_phone(dave), json={"method": "card"})
    assert bought.status_code in (200, 201), bought.text[:300]
    await people.pay_checkout(api, bought.json()["checkoutUrl"])


async def test_prepaid_uses_length_match_and_never_falls_back(api: httpx.AsyncClient) -> None:
    f = await _family(api)
    mine = await on_the_phone(f["dave"])
    pack = await _pack(api, f["coach"])
    await _buy_pack(api, f["dave"], pack)
    assert (await api.get("/v1/credits", headers=mine)).json()["items"][0]["durationMinutes"] == 60
    match = await f["session"]("private", "10:00")
    mismatch = await f["session"]("private", "12:00", durationMinutes=45)
    group = await f["session"]("group", "16:00")
    credits = [(await api.get(f"/v1/sessions/{session}", headers=mine)).json()["credits"] for session in (match, mismatch, group)]
    assert credits == [1, 0, 0]
    base = {"sessionId": match, "playerIds": [f["noah"]], "useCredit": True}
    assert (await api.post("/v1/bookings", headers=mine, json={**base, "method": "venmo"})).json()["error"]["details"]["reason"] == "prepaid_with_method"
    assert (await api.post("/v1/bookings", headers=mine, json={**base, "sessionId": mismatch})).json()["error"]["details"]["reason"] == "prepaid_unavailable"
    assert (await api.post("/v1/bookings", headers=mine, json={**base, "sessionId": group})).json()["error"]["details"]["reason"] == "prepaid_unavailable"
    assert (await api.post("/v1/bookings", headers=mine, json={**base, "playerIds": [f["noah"], f["leo"]]})).json()["error"]["details"][
        "reason"
    ] == "prepaid_not_eligible"
    booked = await api.post("/v1/bookings", headers=mine, json=base)
    assert booked.json()["booking"]["status"] == "confirmed" and booked.json()["booking"]["paymentStatus"] == "credit"
    assert booked.json()["booking"]["payMethod"] is None and booked.json()["checkoutUrl"] is None
    assert (await api.post("/v1/bookings", headers=mine, json=base)).json()["booking"]["id"] == booked.json()["booking"]["id"]
    assert "Prepaid" in (await api.get(f"/v1/bookings/{booked.json()['booking']['id']}", headers=mine)).json()["priceText"]
    assert (await api.get("/v1/credits", headers=mine)).json()["items"][0]["creditsUsed"] == 1


async def test_free_lesson_ignores_credit_and_paid_uses_method(api: httpx.AsyncClient) -> None:
    f = await _family(api)
    mine = await on_the_phone(f["dave"])
    free = await f["session"]("private", "10:00", price_cents=0, methods=[], credits=False)
    paid = await f["session"]("private", "12:00")
    assert (await api.post("/v1/bookings", headers=mine, json={"sessionId": free, "playerIds": [f["leo"]], "useCredit": True})).json()["booking"][
        "paymentStatus"
    ] == "none"
    assert (await api.post("/v1/bookings", headers=mine, json={"sessionId": paid, "playerIds": [f["leo"]], "useCredit": True, "method": "venmo"})).json()[
        "booking"
    ]["payMethod"] == "venmo"


async def test_use_prepaid_answers_auth_matrix(api: httpx.AsyncClient) -> None:
    f = await _family(api)
    mine = await on_the_phone(f["dave"])
    pack = await _pack(api, f["coach"])
    await _buy_pack(api, f["dave"], pack)
    unpaid = (
        await api.post("/v1/bookings", headers=mine, json={"sessionId": await f["session"]("private", "10:00"), "playerIds": [f["leo"]], "method": "venmo"})
    ).json()["booking"]["id"]
    assert (await api.post(f"/v1/bookings/{unpaid}/use-prepaid", headers=mine, json={})).json()["booking"]["paymentStatus"] == "credit"
    assert (await api.post(f"/v1/bookings/{unpaid}/use-prepaid", headers={})).status_code == 401
    assert (await api.post(f"/v1/bookings/{unpaid}/use-prepaid", headers=f["coach"])).status_code == 403
    stranger = await api.post(f"/v1/bookings/{unpaid}/use-prepaid", headers=await on_the_phone(await world.player("Eve Stranger")), json={})
    assert stranger.status_code == 404, stranger.text[:200]


async def test_prepaid_settles_due_but_not_claim_or_card(api: httpx.AsyncClient) -> None:
    f = await _family(api)
    mine = await on_the_phone(f["dave"])
    pack = await _pack(api, f["coach"])
    await _buy_pack(api, f["dave"], pack)

    async def create(time: str, pid: str) -> str:
        made = await api.post("/v1/bookings", headers=mine, json={"sessionId": await f["session"]("private", time), "playerIds": [pid], "method": "venmo"})
        assert made.status_code == 201, made.text[:300]
        return made.json()["booking"]["id"]

    claimed = await create("10:00", f["noah"])
    card = await create("12:00", f["leo"])
    unpaid_session = await f["session"]("private", "14:00")
    unpaid = (await api.post("/v1/bookings", headers=mine, json={"sessionId": unpaid_session, "playerIds": [f["leo"]], "method": "venmo"})).json()["booking"][
        "id"
    ]
    assert (await api.post("/v1/bookings", headers=mine, json={"sessionId": unpaid_session, "playerIds": [f["leo"]], "useCredit": True})).json()["error"][
        "details"
    ]["reason"] == "prepaid_existing_booking"
    assert (await api.post(f"/v1/bookings/{claimed}/mark-sent", headers=mine, json={"method": "venmo"})).status_code == 200
    assert (await api.post(f"/v1/bookings/{card}/pay-balance", headers=mine, json={})).status_code == 200
    assert (await api.post(f"/v1/bookings/{unpaid}/use-prepaid", headers=mine, json={})).json()["booking"]["paymentStatus"] == "credit"
    stranger = await api.post(f"/v1/bookings/{unpaid}/use-prepaid", headers=await on_the_phone(await world.player("Eve Stranger")), json={})
    assert stranger.status_code == 404, stranger.text[:200]
    assert (await api.post(f"/v1/bookings/{claimed}/use-prepaid", headers=mine, json={})).json()["error"]["details"]["reason"] == "claim_pending"
    assert (await api.get("/v1/credits", headers=mine)).json()["items"][0]["creditsUsed"] == 1
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1", [unpaid]) == []
