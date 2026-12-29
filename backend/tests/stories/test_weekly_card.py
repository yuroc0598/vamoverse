import httpx
import pytest

from app.core import db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import run_effects
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone, refusal


async def _weekly(api: httpx.AsyncClient, kind: str = "private") -> dict:
    coach = await world.coach("Alex Card")
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [coach["providerId"]])
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_wk1', charges_enabled = true, payouts_enabled = true WHERE id = $1",
        [coach["providerId"]],
    )
    payer = await world.player("Maya Weekly")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [payer["userId"]])
    start = world.in_days(4)
    lesson = await world.lesson(
        coach,
        kind=kind,
        capacity=1,
        startDate=start,
        endDate=world.in_days(18),
        repeatWeekdays=[world.api_weekday(start)],
        methods=["card"],
        cardTiming="at_booking",
        priceCents=4000,
        acceptsCredits=kind == "private",
        durationMinutes=60,
    )
    sessions = [r["id"] for r in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [lesson["offering"]["id"]])]
    await db.db.query("UPDATE sessions SET price_cents = 7200 WHERE id = $1", [sessions[1]])
    wish = {
        "sessionId": sessions[0],
        "playerIds": [(await db.db.query("SELECT id FROM players WHERE user_id = $1", [payer["userId"]]))[0]["id"]],
        "method": "card",
        "useCredit": False,
        "repeat": {"untilDate": world.in_days(18)},
    }
    return {"coach": coach, "payer": payer, "sessions": sessions, "wish": wish}


@pytest.mark.parametrize("kind", ["private", "hitting"])
async def test_weekly_card_setup_totals_and_retry(api: httpx.AsyncClient, kind: str) -> None:
    made = await _weekly(api, kind)
    mine = await on_the_phone(made["payer"])
    quote = await api.post("/v1/quotes", headers=mine, json={k: v for k, v in made["wish"].items() if k != "useCredit"})
    assert quote.status_code == 200, quote.text[:200]

    assert quote.json()["totalCents"] == sum(c + processing_fee_cents(c) for c in (4000, 7200, 4000))
    first = await api.post("/v1/bookings", headers=mine, json=made["wish"])
    assert first.status_code == 201, first.text[:200]
    body = first.json()
    assert [(b["status"], b["paymentStatus"], b["orderId"]) for b in body["bookings"]] == [("held", "due", None)] * 3
    assert body["checkoutBookingIds"] == [body["booking"]["id"]]
    assert body["message"] == "Save a card to confirm. You’ll be charged the day before each lesson."
    ids = [b["id"] for b in body["bookings"]]
    retry = await api.post("/v1/bookings", headers=mine, json=made["wish"])
    assert retry.status_code == 201, retry.text[:200]
    assert [b["id"] for b in retry.json()["bookings"]] == ids
    assert retry.json()["checkoutUrl"] == body["checkoutUrl"]
    checkout = await api.post(f"/v1/bookings/{ids[1]}/checkout", headers=mine, json={})
    assert checkout.json()["checkoutUrl"] == body["checkoutUrl"]
    live = await db.db.query("SELECT purpose, amount_cents, accept_series FROM payments WHERE booking_id = ANY($1::text[]) AND status = 'pending'", [ids])
    assert live == [{"purpose": "card_setup", "amount_cents": 0, "accept_series": True}]


async def test_prepaid_pack_kept_out_of_weekly_setup(api: httpx.AsyncClient) -> None:
    made = await _weekly(api)
    mine = await on_the_phone(made["payer"])
    pack = await api.post(
        "/v1/coach/packages",
        headers={**await on_the_phone(made["coach"]), "Idempotency-Key": "pack-weekly-01"},
        json={"name": "One private lesson", "credits": 1, "durationMinutes": 60, "priceCents": 4000, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:200]
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers=mine, json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:200]
    paid = await api.post(f"/v1/coach/package-purchases/{bought.json()['purchase']['id']}/mark-paid", headers=await on_the_phone(made["coach"]), json={})
    assert paid.json()["purchase"]["status"] == "active", paid.text[:200]
    credit = await api.post("/v1/bookings", headers=mine, json={**made["wish"], "useCredit": True})
    assert refusal(credit)[2] == "prepaid_with_method"
    assert await db.db.query("SELECT id FROM bookings WHERE booked_by_user_id = $1", [made["payer"]["userId"]]) == []
    weekly = await api.post("/v1/bookings", headers=mine, json=made["wish"])
    assert weekly.status_code == 201, weekly.text[:200]
    ids = [b["id"] for b in weekly.json()["bookings"]]
    assert len(ids) == 3
    assert weekly.json()["checkoutBookingIds"] == [ids[0]]
    live = await db.db.query("SELECT booking_id, purpose FROM payments WHERE booking_id = ANY($1::text[]) AND status = 'pending'", [ids])
    assert live == [{"booking_id": ids[0], "purpose": "card_setup"}]
    mine_credits = await api.get("/v1/credits", headers=mine)
    assert mine_credits.json()["items"][0]["creditsUsed"] == 0


async def test_imminent_lesson_charges_only_it(api: httpx.AsyncClient) -> None:
    made = await _weekly(api)
    mine = await on_the_phone(made["payer"])
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1", [made["sessions"][0]])
    first = await api.post("/v1/bookings", headers=mine, json=made["wish"])
    assert first.status_code == 201, first.text[:200]
    payment = first.json()["checkoutUrl"].split("id=")[1]
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:200]
    again = await api.post("/v1/bookings", headers=mine, json=made["wish"])
    assert [(b["status"], b["paymentStatus"]) for b in again.json()["bookings"]] == [("confirmed", "paid"), ("confirmed", "due"), ("confirmed", "due")]


async def test_prepaid_applies_to_one_unpaid_lesson(api: httpx.AsyncClient) -> None:

    made = await _weekly(api)
    mine = await on_the_phone(made["payer"])
    pack = await api.post(
        "/v1/coach/packages",
        headers={**await on_the_phone(made["coach"]), "Idempotency-Key": "pack-apply-01"},
        json={"name": "One private lesson", "credits": 1, "durationMinutes": 60, "priceCents": 4000, "kinds": ["private"]},
    )
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers=mine, json={"method": "cash"})
    paid = await api.post(f"/v1/coach/package-purchases/{bought.json()['purchase']['id']}/mark-paid", headers=await on_the_phone(made["coach"]), json={})
    assert paid.json()["purchase"]["status"] == "active", paid.text[:200]
    weekly = await api.post("/v1/bookings", headers=mine, json=made["wish"])
    ids = [b["id"] for b in weekly.json()["bookings"]]
    lead, siblings = ids[0], ids[1:]
    payment = weekly.json()["checkoutUrl"].split("id=")[1]
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:200]
    detail = await api.get(f"/v1/bookings/{lead}", headers=mine)
    assert detail.json()["prepaidLessonsLeft"] == 1
    applied = await api.post(f"/v1/bookings/{lead}/use-prepaid", headers=mine, json={})
    assert applied.status_code == 200, applied.text[:200]
    assert (applied.json()["booking"]["paymentStatus"], applied.json()["booking"]["payMethod"]) == ("credit", None)
    for index, session in enumerate(made["sessions"]):
        await db.db.query(
            "UPDATE sessions SET starts_at = now() + make_interval(hours => $2), ends_at = now() + make_interval(hours => $2 + 1) WHERE id = $1",
            [session, 2 + index],
        )
    await run_effects(db.db, await charge_day_before(db.db, ids))
    charges = await db.db.query("SELECT booking_id, status, amount_cents FROM payments WHERE booking_id = ANY($1::text[]) AND purpose = 'booking'", [ids])
    assert len(charges) == 2
    assert {c["booking_id"] for c in charges} == set(siblings)
    assert (await api.get(f"/v1/bookings/{lead}", headers=mine)).json()["booking"]["paymentStatus"] == "credit"


async def test_single_hold_blocks_weekly(api: httpx.AsyncClient) -> None:
    made = await _weekly(api)
    mine = await on_the_phone(made["payer"])
    single = await api.post("/v1/bookings", headers=mine, json={"sessionId": made["wish"]["sessionId"], "method": "card", "useCredit": False})
    assert single.status_code == 201, single.text[:200]
    denied = await api.post("/v1/bookings", headers=mine, json=made["wish"])
    assert refusal(denied)[2] == "existing_lesson_hold"
