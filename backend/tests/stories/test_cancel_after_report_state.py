import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


@pytest.mark.parametrize("answer", [None, True, False])
async def test_a_report_stays_open_after_cancelling_until_the_coach_answers(api: httpx.AsyncClient, database: db.Db, answer: bool | None) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera', cancel_window_hours = 24 WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    lesson = await world.lesson(teacher, priceCents=3500, methods=["venmo", "cash"], startDate=world.in_days(5))
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    parent = await world.player("Dave Kim")
    dave = await on_the_phone(parent)
    made = await api.post("/v1/bookings", headers=keyed(dave), json={"sessionId": session["id"], "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["bookings"][0]["id"] if "bookings" in made.json() else made.json()["booking"]["id"]
    assert (await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=keyed(dave), json={"method": "venmo"})).is_success
    left = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(dave), json={})
    assert left.is_success, left.text[:300]
    if answer is not None:
        [check] = await db.db.query("SELECT id FROM claim_checks WHERE booking_id = $1", [booking_id])
        assert (await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=keyed(coach), json={"got": answer})).is_success
    page = (await api.get(f"/v1/bookings/{booking_id}", headers=dave)).json()
    assert (page["booking"]["status"], page["paidCents"], page["paymentReview"]) == ("cancelled", 0, None)
    if answer is None:
        assert page["claimState"]["messageLabel"] is None and "$35" in page["claimState"]["text"]
    elif answer:
        assert page["claimState"] is None and page["refundDirect"]["amountCents"] == 3500
    else:
        assert page["claimState"]["messageLabel"] is not None and page["refundDirect"] is None
