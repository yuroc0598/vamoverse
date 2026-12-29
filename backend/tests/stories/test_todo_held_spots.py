import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _card_coach(api: httpx.AsyncClient, **changes) -> tuple[dict, str]:
    teacher, _ = await help.coach()
    await help.connect_card(api, teacher)
    base = {"kind": "private", "capacity": 1, "methods": ["card"], "priceCents": 9000, "audience": "all", "startDate": world.in_days(4)}
    lesson = await world.lesson(teacher, **{**base, **changes})
    rows = await help.session_ids(lesson["offering"]["id"])
    return teacher, rows[0]


async def test_card_now_hold_says_amount_and_deadline(api: httpx.AsyncClient) -> None:
    _teacher, session = await _card_coach(api, cardTiming="at_booking")
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, session, method="card")
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=await on_the_phone(maya))
    assert detail.status_code == 200, detail.text[:200]
    hold = detail.json()["hold"]
    assert hold["text"].startswith("Pay $93") and " by card to keep your spot (until " in hold["text"] and hold["text"].endswith(").")
    assert hold["payLabel"] == "Pay"


async def test_pay_after_hold_saves_card_and_charges_nothing(api: httpx.AsyncClient) -> None:
    _teacher, session = await _card_coach(api, cardTiming="after_session")
    dave, _ = await help.player("Dave Kim")
    [mia] = await help.kids(dave, ("Mia Kim",))
    made = await help.book(api, dave, session, playerIds=[mia["id"]], method="card")
    [payment] = await _db.db.query("SELECT purpose FROM payments WHERE booking_id = $1 AND status = 'pending'", [made["booking"]["id"]])
    assert payment["purpose"] == "card_setup"
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=await on_the_phone(dave))
    assert detail.status_code == 200, detail.text[:200]
    hold = detail.json()["hold"]
    assert hold["text"].startswith("Save a card to keep Mia’s spot (until ") and hold["text"].endswith("). Nothing is charged now.")
    assert hold["payLabel"] == "Save card"


async def test_cancelling_uncharge_pay_after_says_so(api: httpx.AsyncClient) -> None:
    _teacher, session = await _card_coach(api, cardTiming="after_session")
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, session, method="card")
    await help.pay_checkout(api, made["checkoutUrl"])
    done = await api.post(f"/v1/bookings/{made['booking']['id']}/cancel", headers=await on_the_phone(maya), json={})
    assert done.status_code == 200, done.text[:200]
    assert done.json()["message"] == "Cancelled. Nothing was charged."
