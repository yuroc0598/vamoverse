from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.bookings.service.paid import on_booking_order_paid
from app.domains.bookings.service.placing import accept_invite
from app.domains.payments.service.core import get_payment
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import business_at, keyed
from tests.stories.test_camp_invites import _connect

PRICE = 4000


def now_is(at: datetime) -> None:
    business_at(at.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"))


async def family(name: str, *kids: str) -> dict[str, Any]:
    parent = await world.player(name)
    return {"phone": await on_the_phone(parent), "user": parent["userId"], "kids": [(await world.junior(parent, kid, 2014))["id"] for kid in kids]}


async def full_class(api: httpx.AsyncClient, timing: str, capacity: int = 2) -> dict[str, Any]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera', stripe_account_id = 'acct_test', charges_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    made = await world.lesson(teacher, audience="juniors", capacity=capacity, priceCents=PRICE, methods=["card", "cash"], cardTiming=timing)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [made["offering"]["id"]])
    room = {"alex": await on_the_phone(teacher), "session": row["id"], "ann": await family("Ann Lee", "Max Lee"), "eve": await family("Eve Park", "Mia Park")}
    assert (await books(api, room, "ann", "cash")).json()["booking"]["status"] == "confirmed"
    return room


async def books(api: httpx.AsyncClient, room: dict[str, Any], who: str, method: str, *kids: str) -> httpx.Response:
    body = {"sessionId": room["session"], "playerIds": [*kids] or room[who]["kids"], "method": method}
    made = await api.post("/v1/bookings", headers=keyed(room[who]["phone"]), json=body)
    assert made.status_code == 201, made.text[:300]
    return made


async def rows(room: dict[str, Any], who: str) -> list[dict[str, Any]]:
    return await db.db.query(
        "SELECT id, player_id, status, pay_method, card_timing, payment_status, price_cents, hold_expires_at, offer_expires_at, waitlisted_at, admitted_at"
        " FROM bookings WHERE session_id = $1 AND player_id = ANY($2) ORDER BY created_at, id",
        [room["session"], room[who]["kids"]],
    )


async def money(room: dict[str, Any], who: str) -> list[tuple[str, int, int]]:
    paid = await db.db.query(
        "SELECT status, amount_cents, refund_requested_cents FROM payments WHERE booking_id = ANY($1) ORDER BY created_at, id",
        [[r["id"] for r in await rows(room, who)]],
    )
    return [(p["status"], p["amount_cents"], p["refund_requested_cents"]) for p in paid]


async def lets_in(api: httpx.AsyncClient, room: dict[str, Any], who: str = "eve", over: bool = True) -> None:
    [waiting] = await rows(room, who)
    assert waiting["status"] == "waitlisted"
    done = await api.post(f"/v1/coach/bookings/{waiting['id']}/admit", headers=keyed(room["alex"]), json={"allowOverLimit": over})
    assert done.is_success, done.text[:300]
    [now] = await rows(room, who)
    assert (now["status"], now["payment_status"], now["price_cents"]) == ("confirmed", "due", PRICE)


async def finishes(api: httpx.AsyncClient, url: str) -> None:
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": re.findall(r"id=(pay_[0-9a-f]+)", url)[0]})
    assert done.is_success, done.text[:300]


async def seated(room: dict[str, Any]) -> int:
    [row] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'", [room["session"]])
    return row["n"]


async def offered(api: httpx.AsyncClient, room: dict[str, Any]) -> None:
    room["pat"] = await family("Pat Cole", "Ivy Cole")
    leaves = (await books(api, room, "pat", "cash")).json()["booking"]["id"]
    assert (await books(api, room, "dave", "cash")).json()["waitlisted"][0]["status"] == "waitlisted"
    assert (await books(api, room, "eve", "cash")).json()["waitlisted"][0]["status"] == "waitlisted"
    gone = await api.post(f"/v1/bookings/{leaves}/cancel", headers=keyed(room["pat"]["phone"]), json={})
    assert gone.is_success, gone.text[:300]
    assert [r["status"] for r in await rows(room, "dave")] == ["offered"]


async def invited(api: httpx.AsyncClient, room: dict[str, Any]) -> None:
    [kid] = room["dave"]["kids"]
    await _connect(api, room["alex"], room["dave"]["phone"], kid)
    asked = await api.post(f"/v1/coach/sessions/{room['session']}/players", headers=keyed(room["alex"]), json={"playerId": kid})
    assert asked.is_success, asked.text[:300]
    assert [r["status"] for r in await rows(room, "dave")] == ["invited"]
    assert (await books(api, room, "eve", "cash")).json()["waitlisted"][0]["status"] == "waitlisted"


async def takes(api: httpx.AsyncClient, room: dict[str, Any], place: str, method: str) -> str | None:
    [row] = await rows(room, "dave")
    phone = room["dave"]["phone"]
    if place == "an offered spot":
        version = (await api.get(f"/v1/bookings/{row['id']}/wait-place", headers=phone)).json()["version"]
        done = await api.post(f"/v1/bookings/{row['id']}/take-offer", headers=keyed(phone), json={"version": version, "method": method})
    else:
        done = await api.post(f"/v1/bookings/{row['id']}/accept-invite", headers=keyed(phone), json={"allInSeries": False, "method": method})
    assert done.is_success, done.text[:300]
    return done.json().get("checkoutUrl")


@pytest.mark.parametrize("timing", ["at_booking", "after_session"])
@pytest.mark.parametrize(("method", "page_open"), [("card", False), ("card", True), ("cash", False)])
@pytest.mark.parametrize("place", ["an offered spot", "an open invitation"])
async def test_the_coach_s_extra_player_takes_nobody_s_answer_away(
    api: httpx.AsyncClient, database: db.Db, place: str, method: str, page_open: bool, timing: str
) -> None:
    room = await full_class(api, timing)
    room["dave"] = await family("Dave Kim", "Leo Kim")
    await (offered if place == "an offered spot" else invited)(api, room)
    url = await takes(api, room, place, method) if page_open else None
    await lets_in(api, room)
    url = url or await takes(api, room, place, method)
    assert (url is not None) == (method == "card")
    if url:
        await finishes(api, url)
    [leo] = await rows(room, "dave")
    paid = method == "card" and timing == "at_booking"
    assert (leo["status"], leo["pay_method"], leo["payment_status"], leo["price_cents"]) == ("confirmed", method, "paid" if paid else "due", PRICE)
    assert await money(room, "dave") == ([("succeeded", PRICE if paid else 0, 0)] if method == "card" else [])
    assert await seated(room) == 3


@pytest.mark.parametrize("timing", ["at_booking", "after_session"])
@pytest.mark.parametrize("kids", [("Leo Kim",), ("Leo Kim", "Zoe Kim")])
async def test_the_coach_s_extra_player_takes_no_place_from_a_family_that_is_paying(
    api: httpx.AsyncClient, database: db.Db, kids: tuple[str, ...], timing: str
) -> None:
    room = await full_class(api, timing, capacity=1 + len(kids))
    room["dave"] = await family("Dave Kim", *kids)
    url = (await books(api, room, "dave", "card")).json()["checkoutUrl"]
    await books(api, room, "eve", "cash")
    await lets_in(api, room)
    await finishes(api, url)
    paid = timing == "at_booking"
    assert [(r["status"], r["payment_status"]) for r in await rows(room, "dave")] == [("confirmed", "paid" if paid else "due")] * len(kids)
    assert await money(room, "dave") == [("succeeded", PRICE if paid else 0, 0)] * len(kids)
    assert await seated(room) == 2 + len(kids)


@pytest.mark.parametrize("late", [timedelta(0), timedelta(minutes=5)])
@pytest.mark.parametrize("kids", [("Leo Kim",), ("Leo Kim", "Zoe Kim")])
@pytest.mark.parametrize("meanwhile", ["nobody", "the coach lets somebody in"])
async def test_a_payment_page_that_ran_out_counts_everybody(
    api: httpx.AsyncClient, database: db.Db, meanwhile: str, kids: tuple[str, ...], late: timedelta
) -> None:
    room = await full_class(api, "at_booking", capacity=1 + len(kids))
    room["dave"] = await family("Dave Kim", *kids)
    url = (await books(api, room, "dave", "card")).json()["checkoutUrl"]
    await books(api, room, "eve", "cash")
    if meanwhile != "nobody":
        await lets_in(api, room)
    ends = max(r["hold_expires_at"] for r in await rows(room, "dave"))
    now_is(ends + late)
    for _ in range(2):
        await finishes(api, url)
    mine = await rows(room, "dave")
    if meanwhile == "nobody":
        assert [(r["status"], r["payment_status"]) for r in mine] == [("confirmed", "paid")] * len(kids)
        assert await money(room, "dave") == [("succeeded", PRICE, 0)] * len(kids)
        assert await seated(room) == 1 + len(kids)
        return
    assert [r["status"] for r in mine] == ["waitlisted"] if len(kids) == 1 else ["offered", "waitlisted"]
    assert all(r["waitlisted_at"] is not None for r in mine)
    assert await money(room, "dave") == [("refunded", PRICE, PRICE)] * len(kids)
    told = await db.db.query("SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'booking.refunded'", [room["dave"]["user"]])
    assert len(told) == 1
    assert await seated(room) == 2


async def test_a_card_saved_too_late_books_nothing_and_leaves_no_bill(api: httpx.AsyncClient, database: db.Db) -> None:
    room = await full_class(api, "after_session")
    room["dave"] = await family("Dave Kim", "Leo Kim")
    url = (await books(api, room, "dave", "card")).json()["checkoutUrl"]
    await books(api, room, "eve", "cash")
    await lets_in(api, room)
    [leo] = await rows(room, "dave")
    now_is(leo["hold_expires_at"])
    await finishes(api, url)
    assert (await rows(room, "dave"))[0]["status"] == "held"
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [leo["id"]])
    assert await expire_holds(db.db) == 1
    [leo] = await rows(room, "dave")
    assert (leo["status"], await money(room, "dave")) == ("expired", [("succeeded", 0, 0)])
    [told] = await db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.expired'", [room["dave"]["user"]])
    assert (told["title"], told["body"].split(",")[0]) == ("Spot released: Clinic", "The time to confirm ran out")
    assert await seated(room) == 2


async def test_only_a_player_above_the_limit_leaves_the_place_of_others_alone(api: httpx.AsyncClient, database: db.Db) -> None:
    room = await full_class(api, "at_booking", capacity=3)
    room["dave"] = await family("Dave Kim", "Leo Kim")
    room["pat"] = await family("Pat Cole", "Ivy Cole")
    await books(api, room, "dave", "card")
    leaves = (await books(api, room, "pat", "cash")).json()["booking"]["id"]
    await books(api, room, "eve", "cash")
    await lets_in(api, room)
    assert [r["admitted_at"] is not None for r in await rows(room, "eve")] == [True]
    gone = await api.post(f"/v1/bookings/{leaves}/cancel", headers=keyed(room["pat"]["phone"]), json={})
    assert gone.is_success, gone.text[:300]
    room["gus"] = await family("Gus Wood", "Ada Wood")
    assert (await books(api, room, "gus", "cash")).json()["waitlisted"][0]["status"] == "waitlisted"
    [again] = await rows(room, "eve")
    await db.db.query("UPDATE bookings SET status = 'waitlisted' WHERE id = $1", [again["id"]])
    await lets_in(api, room, over=False)
    assert [r["admitted_at"] for r in await rows(room, "eve")] == [None]


@pytest.mark.parametrize("ran_out", [False, True])
async def test_a_weekly_card_books_every_date_that_still_has_its_place(api: httpx.AsyncClient, database: db.Db, ran_out: bool) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_test', charges_enabled = true WHERE id = $1", [teacher["providerId"]]
    )
    weekly = {"startDate": world.in_days(3), "repeat_weekdays": [world.weekday_in(3)], "end_date": world.in_days(17)}
    made = await world.lesson(teacher, audience="juniors", capacity=2, priceCents=PRICE, methods=["card", "cash"], **weekly)
    dates = [r["id"] for r in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [made["offering"]["id"]])]
    assert len(dates) == 3
    room = {"alex": await on_the_phone(teacher), "session": dates[1], "ann": await family("Ann Lee", "Max Lee"), "eve": await family("Eve Park", "Mia Park")}
    room["dave"] = await family("Dave Kim", "Leo Kim")
    urls = {}
    for who, method in (("ann", "cash"), ("dave", "card")):
        body = {"sessionId": dates[0], "playerIds": room[who]["kids"], "method": method, "repeat": {"untilDate": world.in_days(17)}}
        booked = await api.post("/v1/bookings", headers=keyed(room[who]["phone"]), json=body)
        assert booked.status_code == 201, booked.text[:300]
        urls[who] = booked.json()["checkoutUrl"]
    await books(api, room, "eve", "cash")
    await lets_in(api, room)
    held = await db.db.query("SELECT status, hold_expires_at FROM bookings WHERE player_id = $1", [room["dave"]["kids"][0]])
    assert [r["status"] for r in held] == ["held"] * 3
    if ran_out:
        now_is(max(r["hold_expires_at"] for r in held))
    await finishes(api, urls["dave"])
    mine = await db.db.query(
        "SELECT b.status, b.card_timing FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = $1 ORDER BY s.starts_at",
        [room["dave"]["kids"][0]],
    )
    assert [r["status"] for r in mine] == ["confirmed", "held" if ran_out else "confirmed", "confirmed"]
    assert {r["card_timing"] for r in mine} == {"day_before"}
    told = await db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.partly_confirmed'", [room["dave"]["user"]])
    assert [t["title"] for t in told] == (["2 of 3 lessons confirmed"] if ran_out else [])


@pytest.mark.parametrize("room_left", [False, True])
async def test_an_invitation_that_ran_out_books_nothing(api: httpx.AsyncClient, database: db.Db, room_left: bool) -> None:
    room = await full_class(api, "at_booking")
    room["dave"] = await family("Dave Kim", "Leo Kim")
    await invited(api, room)
    if not room_left:
        await lets_in(api, room)
    [leo] = await rows(room, "dave")
    now_is(leo["offer_expires_at"])
    late = await api.post(f"/v1/bookings/{leo['id']}/accept-invite", headers=keyed(room["dave"]["phone"]), json={"allInSeries": False, "method": "cash"})
    assert (late.status_code, late.json()["error"]["details"]["reason"]) == (409, "offer_expired"), late.text[:300]
    async with db.tx() as t:
        with pytest.raises(AppError) as refused:
            await accept_invite(t, leo["id"], "cash")
    assert refused.value.reason == "offer_expired"
    assert [r["status"] for r in await rows(room, "dave")] == ["invited"]
    assert await seated(room) == (1 if room_left else 2)


@pytest.mark.parametrize("ended", [(), ("Zoe",), ("Leo", "Zoe")])
@pytest.mark.parametrize("occupied", [False, True])
@pytest.mark.parametrize("status", ["offered", "invited"])
async def test_a_shared_payment_is_refused_as_a_whole_once_an_answer_has_ended(
    api: httpx.AsyncClient, database: db.Db, status: str, occupied: bool, ended: tuple[str, ...]
) -> None:
    room = await full_class(api, "at_booking", capacity=3)
    room["dave"] = await family("Dave Kim", "Leo Kim", "Zoe Kim")
    await books(api, room, "dave", "card")
    if occupied:
        await books(api, room, "eve", "cash")
        await lets_in(api, room)
    ends = (await rows(room, "dave"))[0]["hold_expires_at"]
    now_is(ends)
    for name, kid in zip(("Leo", "Zoe"), room["dave"]["kids"], strict=True):
        await db.db.query(
            "UPDATE bookings SET status = $3, hold_expires_at = NULL, offer_expires_at = $4 WHERE session_id = $1 AND player_id = $2",
            [room["session"], kid, status, ends if name in ended else ends + timedelta(minutes=5)],
        )
    ids = [r["id"] for r in await db.db.query("SELECT id FROM payments WHERE payer_user_id = $1 ORDER BY id", [room["dave"]["user"]])]
    async with db.tx() as t:
        await t.query("UPDATE payments SET status = 'succeeded' WHERE id = ANY($1)", [ids])
        payments = [p for i in ids if (p := await get_payment(t, i)) is not None]
        effects = await on_booking_order_paid(t, payments, "paid")
    assert sorted(effects["refunds"]) == (ids if ended else [])
    paid = await db.db.query(
        "SELECT amount_cents, processing_fee_cents AS fee, refund_requested_cents AS back, fee_refund_requested_cents AS fee_back"
        " FROM payments WHERE id = ANY($1)",
        [ids],
    )
    assert len(paid) == 2 and all(p["amount_cents"] == PRICE and p["fee"] > 0 for p in paid)
    assert all((p["back"], p["fee_back"]) == ((PRICE, p["fee"]) if ended else (0, 0)) for p in paid)
    assert [(r["status"], r["payment_status"]) for r in await rows(room, "dave")] == [("expired", "refunded") if ended else ("confirmed", "paid")] * 2
    assert await seated(room) == 1 + occupied + (0 if ended else 2)
    told = await db.db.query("SELECT kind FROM notifications WHERE user_id = $1 AND kind IN ('booking.refunded', 'booking.confirmed')", [room["dave"]["user"]])
    assert [t["kind"] for t in told] == ["booking.refunded" if ended else "booking.confirmed"]
