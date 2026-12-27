from datetime import UTC, datetime
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.bookings.coach_schemas import AddPlayer
from app.domains.bookings.service import coach_sessions as coach_sessions_svc
from app.domains.bookings.service.checkout import booking_checkout_url
from tests import world
from tests.api.people import on_the_phone
from tests.stories.after_lessons import charged_after_the_lessons
from tests.stories.conftest import keyed


async def _coach() -> tuple[dict, dict[str, str]]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_w1_it', charges_enabled = true,"
        " venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher, await on_the_phone(teacher)


async def _lesson(teacher: dict, methods: list[str], timing: str | None = None, start_time: str = "18:00") -> tuple[str, str]:
    kw: dict = {"kind": "private", "capacity": 1, "priceCents": 6000, "methods": methods, "accepts_credits": True, "audience": "adults"}
    kw["startTime"] = start_time
    if timing:
        kw["card_timing"] = timing
    group = await world.lesson(teacher, **kw)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    return group["offering"]["id"], row["id"]


async def _pack(teacher: dict, payer: dict, total: int = 10, used: int = 0) -> str:
    pkg, purchase = f"pkg_{uuid4().hex[:8]}", f"pkp_{uuid4().hex[:8]}"
    await db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Ten', $3, 80000, '{private}', 60)",
        [pkg, teacher["providerId"], total],
    )
    await db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, duration_minutes, credits_total, credits_used, status)"
        " VALUES ($1, $2, $3, $4, '{private}', 60, $5, $6, 'active')",
        [purchase, pkg, teacher["providerId"], payer["userId"], total, used],
    )
    return purchase


async def _invited(teacher: dict, payer: dict, session_id: str) -> str:
    group = await world.lesson(teacher, capacity=8, priceCents=0, startTime="09:00")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(payer, row["id"])
    placed = await coach_sessions_svc.add_player_to_session(db.db, teacher["providerId"], session_id, AddPlayer(player_id=payer["playerId"], all_future=False))
    return placed["results"][0]["bookingId"]


async def _balance(payer: dict, teacher: dict) -> int:
    [row] = await db.db.query(
        "SELECT (credits_total - credits_used)::int AS left FROM package_purchases WHERE owner_user_id = $1 AND provider_id = $2",
        [payer["userId"], teacher["providerId"]],
    )
    return row["left"]


async def _booking_row(booking_id: str) -> dict:
    [row] = await db.db.query(
        'SELECT status, payment_status AS "payment", pay_method AS "method", card_timing AS "timing", package_purchase_id AS "pack"'
        " FROM bookings WHERE id = $1",
        [booking_id],
    )
    return dict(row)


async def _accept(api: httpx.AsyncClient, phone: dict[str, str], booking_id: str, body: dict) -> httpx.Response:
    return await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=keyed(phone), json=body)


def _iso(at: datetime) -> str:
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")


METHOD_MIXES = [["card"], ["venmo"], ["cash"], ["zelle"], ["card", "venmo"], ["card", "venmo", "zelle", "cash"], ["venmo", "cash"]]

BODIES = [{"method": None, "useCredit": True}, {"useCredit": True}]


@pytest.mark.parametrize("methods", METHOD_MIXES)
@pytest.mark.parametrize("body", BODIES)
async def test_prepaid_accept_books_confirmed(api: httpx.AsyncClient, database: db.Db, methods: list[str], body: dict) -> None:
    teacher, _ = await _coach()
    payer = await world.player("Prepaid Pam")
    phone = await on_the_phone(payer)
    _, session_id = await _lesson(teacher, methods)
    booking_id = await _invited(teacher, payer, session_id)
    await _pack(teacher, payer)
    made = await _accept(api, phone, booking_id, body)
    assert made.status_code == 200, made.text[:300]
    assert made.json()["checkoutUrl"] is None
    row = await _booking_row(booking_id)
    assert (row["status"], row["payment"], row["method"], row["timing"]) == ("confirmed", "credit", None, None)
    assert row["pack"]
    assert await _balance(payer, teacher) == 9
    payments = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
    assert payments == []


async def test_prepaid_wins_over_a_sent_method(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach()
    payer = await world.player("Cash Cal")
    phone = await on_the_phone(payer)
    _, session_id = await _lesson(teacher, ["card", "venmo", "cash"])
    booking_id = await _invited(teacher, payer, session_id)
    await _pack(teacher, payer)
    made = await _accept(api, phone, booking_id, {"method": "cash", "useCredit": True})
    assert made.status_code == 200, made.text[:300]
    row = await _booking_row(booking_id)
    assert (row["status"], row["payment"], row["method"]) == ("confirmed", "credit", None)


@pytest.mark.parametrize("timing", ["at_booking", "after_session", "day_before"])
@pytest.mark.parametrize("saved", [False, True])
async def test_prepaid_card_timings_charge_nothing(api: httpx.AsyncClient, database: db.Db, timing: str, saved: bool) -> None:
    teacher, _ = await _coach()
    payer = await world.player("Timing Tam")
    phone = await on_the_phone(payer)
    _, session_id = await _lesson(teacher, ["card"], timing)
    booking_id = await _invited(teacher, payer, session_id)
    await _pack(teacher, payer)
    if saved:
        await db.db.query(
            "INSERT INTO payment_methods (id, user_id, processor, brand, last4)"
            " SELECT $2, booked_by_user_id, 'dev', 'visa', '4242' FROM bookings WHERE id = $1",
            [booking_id, f"pm_{uuid4().hex}"],
        )
    made = await _accept(api, phone, booking_id, {"useCredit": True})
    assert made.status_code == 200, made.text[:300]
    assert await charged_after_the_lessons([booking_id]) == []
    assert await db.db.query("SELECT id FROM payments") == []
    assert await _balance(payer, teacher) == 9
    row = await _booking_row(booking_id)
    assert (row["status"], row["payment"]) == ("attended", "credit")


async def test_last_lesson_for_two_invites_books_one(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach()
    payer = await world.player("Last Les")
    phone = await on_the_phone(payer)
    _, first_id = await _lesson(teacher, ["card", "venmo", "cash"])
    _, second_id = await _lesson(teacher, ["card", "venmo", "cash"], start_time="19:00")
    first = await _invited(teacher, payer, first_id)
    second = await _invited(teacher, payer, second_id)
    await _pack(teacher, payer, total=10, used=9)
    assert (await _accept(api, phone, first, {"useCredit": True})).status_code == 200
    refused = await _accept(api, phone, second, {"useCredit": True})
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "prepaid_unavailable"
    assert (await _booking_row(second))["status"] == "invited"
    assert await _balance(payer, teacher) == 0


async def test_same_tap_twice_uses_one_lesson(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach()
    payer = await world.player("Twice Tess")
    phone = await on_the_phone(payer)
    _, session_id = await _lesson(teacher, ["card"])
    booking_id = await _invited(teacher, payer, session_id)
    await _pack(teacher, payer)
    assert (await _accept(api, phone, booking_id, {"useCredit": True})).status_code == 200
    again = await _accept(api, phone, booking_id, {"useCredit": True})
    assert again.status_code == 409, again.text[:300]
    assert await _balance(payer, teacher) == 9


async def test_page_opened_before_is_closed(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach()
    payer = await world.player("Page Pat")
    phone = await on_the_phone(payer)
    _, session_id = await _lesson(teacher, ["card"])
    booking_id = await _invited(teacher, payer, session_id)
    await _pack(teacher, payer)
    url = await booking_checkout_url(db.db, booking_id)
    assert url
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id])
    made = await _accept(api, phone, booking_id, {"useCredit": True})
    assert made.status_code == 200, made.text[:300]
    assert made.json()["checkoutUrl"] is None
    [page] = await db.db.query("SELECT status FROM payments WHERE id = $1", [payment["id"]])
    assert page["status"] == "canceled"
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).status_code in (200, 404, 409, 422)
    [late] = await db.db.query("SELECT status FROM payments WHERE id = $1", [payment["id"]])
    assert late["status"] == "canceled"
    row = await _booking_row(booking_id)
    assert (row["status"], row["payment"]) == ("confirmed", "credit")


async def test_ended_full_and_unfitting_invites_book_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach()
    payer = await world.player("Unfit Uli")
    phone = await on_the_phone(payer)
    _, session_id = await _lesson(teacher, ["card", "venmo", "cash"])
    booking_id = await _invited(teacher, payer, session_id)
    await _pack(teacher, payer)
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
    ended = await _accept(api, phone, booking_id, {"useCredit": True})
    assert ended.status_code == 409, ended.text[:300]
    assert ended.json()["error"]["details"]["reason"] == "offer_expired"
    _, full_session = await _lesson(teacher, ["cash"], start_time="19:00")
    other = await world.player("Full Fay")
    group2 = await world.lesson(teacher, capacity=8, priceCents=0, startTime="09:00")
    [row2] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group2["offering"]["id"]])
    await world.booked(other, row2["id"])
    await world.booked(other, full_session, method="cash")
    _, spare_session = await _lesson(teacher, ["cash"], start_time="20:00")
    full_bid = await _invited(teacher, payer, spare_session)
    await db.db.query("UPDATE bookings SET session_id = $1 WHERE id = $2", [full_session, full_bid])
    full = await _accept(api, phone, full_bid, {"useCredit": True})
    assert full.status_code == 409, full.text[:300]
    assert full.json()["error"]["details"]["reason"] == "session_full"
    assert (await _booking_row(full_bid))["status"] == "invited"
    assert await _balance(payer, teacher) == 10
    no_prepaid = await world.lesson(
        teacher, kind="private", capacity=1, priceCents=6000, methods=["card"], accepts_credits=False, audience="adults", startTime="20:00"
    )
    [norow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [no_prepaid["offering"]["id"]])
    group_id = await _invited(teacher, payer, norow["id"])
    unfit = await _accept(api, phone, group_id, {"useCredit": True})
    assert unfit.status_code == 409, unfit.text[:300]
    assert unfit.json()["error"]["details"]["reason"] == "prepaid_not_eligible"
    assert (await _booking_row(group_id))["status"] == "invited"
    assert await _balance(payer, teacher) == 10


async def test_credit_words_say_prepaid(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach()
    payer = await world.player("Wording Wren")
    phone = await on_the_phone(payer)
    _, session_id = await _lesson(teacher, ["card", "venmo", "cash"])
    booking_id = await _invited(teacher, payer, session_id)
    await _pack(teacher, payer)
    assert (await _accept(api, phone, booking_id, {"useCredit": True})).status_code == 200
    [coach] = await db.db.query(
        "SELECT title, body FROM notifications WHERE kind = 'booking.new' AND user_id = $1 ORDER BY created_at DESC LIMIT 1", [teacher["userId"]]
    )
    assert "prepaid" in f"{coach['title']} {coach['body']}".lower()
    assert not any(w in f"{coach['title']} {coach['body']}".lower() for w in ("card", "venmo", "cash", "zelle"))
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=phone)).json()
    assert "prepaid" in (detail.get("priceText") or "").lower(), detail.get("priceText")
    thread = (await api.get("/v1/todo/thread", headers=phone)).json()
    assert thread["open"] == [] or all("card" not in (i.get("title", "") + i.get("detail", "")).lower() for i in thread["open"])


async def _series(teacher: dict, payer: dict) -> tuple[str, list[str]]:
    group = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=6000,
        methods=["card", "venmo"],
        accepts_credits=True,
        audience="adults",
        repeat_weekdays=[world.weekday_in(2)],
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 2", [group["offering"]["id"]])
    assert len(rows) == 2
    first = await _invited(teacher, payer, rows[0]["id"])
    second = await _invited(teacher, payer, rows[1]["id"])
    return first, [first, second]


@pytest.mark.parametrize("left", [1, 2])
async def test_series_credit_books_all_or_nothing(api: httpx.AsyncClient, database: db.Db, left: int) -> None:
    teacher, _ = await _coach()
    payer = await world.player("Series Sam")
    phone = await on_the_phone(payer)
    first, ids = await _series(teacher, payer)
    await _pack(teacher, payer, total=10, used=10 - left)
    made = await _accept(api, phone, first, {"useCredit": True, "allInSeries": True})
    if left == 2:
        assert made.status_code == 200, made.text[:300]
        for bid in ids:
            assert (await _booking_row(bid))["payment"] == "credit"
        assert await _balance(payer, teacher) == 0
    else:
        assert made.status_code == 409, made.text[:300]
        for bid in ids:
            assert (await _booking_row(bid))["status"] == "invited"
        assert await _balance(payer, teacher) == 1
