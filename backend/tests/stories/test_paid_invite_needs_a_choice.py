import httpx
import pytest

from app.core import db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone
from tests.stories.after_lessons import charged_after_the_lessons
from tests.stories.conftest import keyed

WAYS = [["card"], ["venmo"], ["cash"], ["card", "venmo", "cash"]]


async def _invited(
    price: int, methods: list[str], *, card: bool = False, lessons: int = 0, series: bool = False, timing: str = "after_session"
) -> tuple[dict[str, str], list[str]]:
    teacher = await world.coach("Coach")
    provider = teacher["providerId"]
    paid = "venmo_handle = 'alex-tennis', stripe_account_id = 'acct_test_choice', charges_enabled = true"
    await db.db.query(f"UPDATE providers SET safety_status = 'verified', {paid} WHERE id = $1", [provider])
    maya = await world.player("Maya Chen")
    await accept_request(db.db, teacher, (await request_connection(db.db, maya, teacher["userId"], None))["requestId"])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    if card:
        saved = "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default)"
        await db.db.query(f"{saved} VALUES ('pm_choice', $1, 'dev', 'visa', '4242', true)", [maya["userId"]])
    if lessons:
        await db.db.query(
            "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes)"
            " VALUES ('pkg_choice', $1, 'Ten privates', 10, 50000, '{private}', 60)",
            [provider],
        )
        await db.db.query(
            "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, status)"
            " VALUES ('pkp_choice', 'pkg_choice', $1, $2, '{private}', $3, 60, 'active')",
            [provider, maya["userId"], lessons],
        )
    asked: dict = {"kind": "private", "capacity": 1, "priceCents": price, "audience": "all", "forPlayerId": me["id"], "startDate": world.in_days(3)}
    if price:
        asked |= {"methods": methods, "cardTiming": timing}
    if series:
        asked |= {"repeatWeekdays": [0, 1, 2, 3, 4, 5, 6], "endDate": world.in_days(6)}
    if lessons and price:
        asked["acceptsCredits"] = True
    lesson = await world.lesson(teacher, **asked)
    rows = await db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 ORDER BY s.starts_at", [lesson["offering"]["id"]]
    )
    return await on_the_phone(maya), [row["id"] for row in rows]


async def _state(ids: list[str]) -> list[tuple[str, str | None, str | None]]:
    rows = await db.db.query("SELECT status, pay_method, package_purchase_id FROM bookings WHERE id = ANY($1) ORDER BY id", [ids])
    return [(row["status"], row["pay_method"], row["package_purchase_id"]) for row in rows]


async def _nothing_moves(ids: list[str]) -> None:
    assert await charged_after_the_lessons(ids) == []
    assert await db.db.query("SELECT id FROM payments") == []


@pytest.mark.parametrize("timing", ["after_session", "day_before"])
@pytest.mark.parametrize("series", [False, True], ids=["one date", "whole series"])
async def test_a_chosen_card_pays_every_date_once_at_the_invited_price(api: httpx.AsyncClient, timing: str, series: bool) -> None:
    phone, ids = await _invited(6000, ["card"], card=True, lessons=5, series=series, timing=timing)
    await _class_costs(ids, 8000, ["card"], timing)
    taken = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json={"allInSeries": series, "method": "card"})
    assert (taken.status_code, taken.json()["confirmed"]) == (200, len(ids)), taken.text[:300]
    assert await charged_after_the_lessons(ids) == [(booking_id, 6000) for booking_id in sorted(ids)]


@pytest.mark.parametrize("body", [{}, {"allInSeries": False}, {"method": None}, {"allInSeries": True}, {"sent": False}, {"useCredit": False}], ids=str)
@pytest.mark.parametrize("methods", WAYS, ids="+".join)
@pytest.mark.parametrize("card", [False, True], ids=["no card", "saved card"])
async def test_nothing_is_booked_without_a_choice(api: httpx.AsyncClient, methods: list[str], card: bool, body: dict) -> None:
    phone, ids = await _invited(6000, methods, card=card, lessons=5)
    before = await _state(ids)
    asked = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json=body)
    assert (asked.status_code, asked.json()["error"]["message"]) == (400, "Choose how you’ll pay."), asked.text[:300]
    assert asked.json()["error"]["details"]["reason"] == "method_required"
    assert await _state(ids) == before == [("invited", None, None)]
    assert (await db.db.query("SELECT credits_used AS used FROM package_purchases"))[0]["used"] == 0
    await _nothing_moves(ids)


@pytest.mark.parametrize("series", [False, True], ids=["this date", "whole series"])
async def test_a_series_needs_the_choice_too(api: httpx.AsyncClient, series: bool) -> None:
    phone, ids = await _invited(6000, ["card"], card=True, series=True, timing="day_before")
    assert len(ids) == 4
    asked = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json={"allInSeries": series})
    assert (asked.status_code, asked.json()["error"]["details"]["reason"]) == (400, "method_required"), asked.text[:300]
    assert await _state(ids) == [("invited", None, None)] * 4
    await _nothing_moves(ids)


async def _class_costs(ids: list[str], price: int, methods: list[str], timing: str | None) -> None:
    now = "price_cents = $2, pay_methods = $3, card_timing = $4"
    await db.db.query(f"UPDATE offerings SET {now} WHERE id = (SELECT offering_id FROM bookings WHERE id = $1)", [ids[0], price, methods, timing])
    await db.db.query("UPDATE sessions SET price_cents = $2 WHERE id IN (SELECT session_id FROM bookings WHERE id = ANY($1))", [ids, price])


@pytest.mark.parametrize("body", [{}, {"allInSeries": True}, {"method": None}], ids=str)
@pytest.mark.parametrize("card", [False, True], ids=["no card", "saved card"])
@pytest.mark.parametrize(
    ("methods", "timing"),
    [(["card"], "at_booking"), (["card"], "after_session"), (["venmo"], None), (["cash"], None), (["card", "cash"], "after_session")],
    ids=["card now", "card later", "venmo", "cash", "card or cash"],
)
async def test_a_free_invite_stays_free_when_the_class_gets_a_price(
    api: httpx.AsyncClient, methods: list[str], timing: str | None, card: bool, body: dict
) -> None:
    phone, ids = await _invited(0, [], card=card)
    await _class_costs(ids, 5500, methods, timing)
    taken = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json=body)
    assert (taken.status_code, taken.json().get("confirmed"), taken.json().get("checkoutUrl")) == (200, 1, None), taken.text[:300]
    [row] = await db.db.query("SELECT status, payment_status, pay_method, price_cents FROM bookings WHERE id = $1", [ids[0]])
    assert (row["status"], row["payment_status"], row["pay_method"], row["price_cents"]) == ("confirmed", "none", None, 0)
    await _nothing_moves(ids)


async def _booking(booking_id: str) -> tuple[str, str, str | None, str | None, int]:
    [row] = await db.db.query("SELECT status, payment_status, pay_method, package_purchase_id AS pack, price_cents FROM bookings WHERE id = $1", [booking_id])
    return row["status"], row["payment_status"], row["pay_method"], row["pack"], row["price_cents"]


async def _used() -> int:
    [row] = await db.db.query("SELECT credits_used AS used FROM package_purchases")
    return row["used"]


@pytest.mark.parametrize("price", [8000, 3000], ids=["class costs more now", "class costs less now"])
@pytest.mark.parametrize(
    ("body", "booked", "pays"),
    [
        ({"method": "cash"}, ("confirmed", "due", "cash", None, 6000), None),
        ({"method": "venmo", "sent": True}, ("confirmed", "due", "venmo", None, 6000), None),
        ({"method": "card"}, ("invited", "due", "card", None, 6000), 6000),
        ({"useCredit": True}, ("confirmed", "credit", None, "pkp_choice", 6000), None),
    ],
    ids=["cash", "venmo", "card", "prepaid"],
)
async def test_the_invited_price_stays_whatever_the_class_costs_now(api: httpx.AsyncClient, price: int, body: dict, booked: tuple, pays: int | None) -> None:
    ways = ["card", "venmo", "cash"]
    phone, ids = await _invited(6000, ways, lessons=5, timing="at_booking")
    await _class_costs(ids, price, ways, "at_booking")
    seen = (await api.get(f"/v1/bookings/{ids[0]}", headers=phone)).json()
    assert (seen["booking"]["priceCents"], {way["priceCents"] for way in seen["invite"]["payOptions"]}) == (6000, {6000})
    refused = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json={"allInSeries": False})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (400, "method_required"), refused.text[:300]
    taken = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json=body)
    assert taken.status_code == 200, taken.text[:300]
    assert await _booking(ids[0]) == booked
    assert await _used() == (1 if body.get("useCredit") else 0)
    assert [row["amount_cents"] for row in await db.db.query("SELECT amount_cents FROM payments")] == ([pays] if pays else [])


@pytest.mark.parametrize("body", [{}, {"useCredit": True}, {"allInSeries": True, "useCredit": True}], ids=str)
async def test_a_free_invite_never_uses_a_prepaid_lesson(api: httpx.AsyncClient, body: dict) -> None:
    phone, ids = await _invited(0, [], card=True, lessons=5)
    await _class_costs(ids, 5500, ["card"], "after_session")
    await db.db.query("UPDATE offerings SET accepts_credits = true")
    taken = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json=body)
    assert (taken.status_code, taken.json().get("confirmed")) == (200, 1), taken.text[:300]
    assert (await _booking(ids[0]), await _used()) == (("confirmed", "none", None, None, 0), 0)
    await _nothing_moves(ids)


@pytest.mark.parametrize("told", [True, False], ids=["made free by the coach", "from before the update"])
@pytest.mark.parametrize("body", [{}, {"useCredit": True}, {"method": "cash"}], ids=str)
async def test_an_invite_follows_a_class_that_got_free(api: httpx.AsyncClient, told: bool, body: dict) -> None:
    phone, ids = await _invited(6000, ["cash"], lessons=5, series=True)
    [row] = await db.db.query("SELECT offering_id AS id, provider_id AS coach FROM bookings WHERE id = $1", [ids[0]])
    if told:
        [owner] = await db.db.query("SELECT user_id AS id FROM providers WHERE id = $1", [row["coach"]])
        coach = await on_the_phone({"userId": owner["id"], "providerId": row["coach"]})
        done = await api.patch(f"/v1/coach/offerings/{row['id']}", headers=coach, json={"priceCents": 0, "methods": [], "acceptsCredits": False})
        assert done.is_success, done.text[:300]
        seen = (await api.get(f"/v1/bookings/{ids[0]}", headers=phone)).json()
        assert (seen["booking"]["priceCents"], seen["invite"]["payOptions"]) == (0, [])
    else:
        await _class_costs(ids, 0, [], None)
    taken = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json={"allInSeries": True, **body})
    assert (taken.status_code, taken.json().get("confirmed")) == (200, len(ids)), taken.text[:300]
    assert {await _booking(booking_id) for booking_id in ids} == {("confirmed", "none", None, None, 0)}
    assert await _used() == 0


async def test_making_a_class_free_leaves_booked_dates_alone(api: httpx.AsyncClient) -> None:
    phone, ids = await _invited(6000, ["cash"], series=True)
    taken = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json={"method": "cash"})
    assert taken.is_success, taken.text[:300]
    [row] = await db.db.query(
        "SELECT b.offering_id AS id, p.user_id AS coach FROM bookings b JOIN providers p ON p.id = b.provider_id WHERE b.id = $1", [ids[0]]
    )
    done = await api.patch(f"/v1/coach/offerings/{row['id']}", headers=await on_the_phone({"userId": row["coach"]}), json={"priceCents": 0, "methods": []})
    assert done.is_success, done.text[:300]
    assert await _booking(ids[0]) == ("confirmed", "due", "cash", None, 6000)
    assert [await _booking(booking_id) for booking_id in ids[1:]] == [("invited", "none", None, None, 0)] * 3


async def test_an_invite_that_costs_something_now_needs_the_choice(api: httpx.AsyncClient) -> None:
    phone, ids = await _invited(0, [], card=True)
    await _class_costs(ids, 6000, ["card"], "after_session")
    await db.db.query("UPDATE bookings SET price_cents = 6000 WHERE id = $1", [ids[0]])
    asked = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json={"allInSeries": False})
    assert (asked.status_code, asked.json()["error"]["details"]["reason"]) == (400, "method_required"), asked.text[:300]
    assert await _state(ids) == [("invited", None, None)]


@pytest.mark.parametrize("series", [False, True], ids=["single", "series"])
async def test_a_free_invite_is_accepted_with_a_tap(api: httpx.AsyncClient, series: bool) -> None:
    phone, ids = await _invited(0, [], series=series)
    taken = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json={"allInSeries": series})
    assert (taken.status_code, taken.json()["confirmed"], taken.json()["checkoutUrl"]) == (200, len(ids), None), taken.text[:300]
    assert {status for status, _way, _pack in await _state(ids)} == {"confirmed"}


async def test_the_choice_that_was_made_still_counts(api: httpx.AsyncClient) -> None:
    phone, ids = await _invited(6000, ["card", "venmo"], card=True, lessons=5)
    taken = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(phone), json={"method": "card"})
    assert (taken.status_code, taken.json()["confirmed"]) == (200, 1), taken.text[:300]
    assert await _state(ids) == [("confirmed", "card", None)]
