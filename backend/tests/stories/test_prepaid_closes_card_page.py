from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.core.db import tx
from app.domains.bookings.service import request_cards
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.payments.service.processor import get_processor
from app.domains.schedule.service.sessions import require_session
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.after_lessons import charged_after_the_lessons
from tests.stories.conftest import keyed


@pytest.fixture
async def asked(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> dict[str, list[str]]:
    calls: dict[str, list[str]] = {"ended": [], "captured": [], "released": []}
    processor = await get_processor()

    async def ended(session_id: str) -> None:
        [page] = await db.db.query("SELECT status FROM payments WHERE checkout_session_id = $1", [session_id])
        assert page["status"] == "canceled"
        calls["ended"].append(session_id)

    async def captured(payment_intent_id: str, payment_id: str) -> None:
        calls["captured"].append(payment_id)

    async def released(payment_intent_id: str, payment_id: str) -> None:
        calls["released"].append(payment_id)

    monkeypatch.setattr(processor, "expire_checkout", ended)
    monkeypatch.setattr(processor, "capture_payment", captured)
    monkeypatch.setattr(processor, "release_payment", released)
    return calls


class Lesson:
    def __init__(self, api: httpx.AsyncClient, teacher: dict, family: dict, phone: dict[str, str], booking_id: str) -> None:
        self.api, self.teacher, self.family, self.phone, self.booking_id = api, teacher, family, phone, booking_id

    async def ask(self, path: str, body: dict | None = None) -> httpx.Response:
        return await self.api.post(f"/v1/bookings/{self.booking_id}/{path}", headers=keyed(self.phone), json=body or {})

    async def page(self) -> dict:
        [page] = await db.db.query("SELECT id, checkout_session_id AS session, status, purpose FROM payments WHERE booking_id = $1", [self.booking_id])
        return page

    async def booking(self) -> tuple:
        [row] = await db.db.query("SELECT status, payment_status, pay_method, card_timing FROM bookings WHERE id = $1", [self.booking_id])
        return tuple(row.values())

    async def left(self) -> int:
        [row] = await db.db.query("SELECT (credits_total - credits_used)::int AS n FROM package_purchases WHERE owner_user_id = $1", [self.family["userId"]])
        return row["n"]

    async def finish(self, page: dict) -> str:
        event = {
            "type": "checkout.completed",
            "paymentId": page["id"],
            "paymentIntentId": f"pi_dev_{page['id']}" if page["purpose"] == "booking" else None,
            "card": {"id": "pm_late", "brand": "visa", "last4": "4242"},
            "sessionId": page["session"],
        }
        return await apply_processor_event(db.db, f"evt_{uuid4().hex}", event, "dev")


async def _teacher() -> dict:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_pages', venmo_handle = 'coachvenmo' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _session(teacher: dict, **changes: object) -> str:
    wish = {"kind": "private", "capacity": 1, "priceCents": 6000, "methods": ["card", "cash"], "acceptsCredits": True, "audience": "adults"}
    made = await world.lesson(teacher, **{**wish, **changes})
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    return session["id"]


async def _pack(teacher: dict, family: dict, left: int) -> None:
    pack_id = f"pkg_{uuid4().hex[:12]}"
    await db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Ten', 10, 80000, '{private}', 60)",
        [pack_id, teacher["providerId"]],
    )
    await db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, duration_minutes, credits_total, credits_used, status)"
        " VALUES ($1, $2, $3, $4, '{private}', 60, 10, $5, 'active')",
        [f"pkp_{uuid4().hex[:12]}", pack_id, teacher["providerId"], family["userId"], 10 - left],
    )


async def _invited(api: httpx.AsyncClient, left: int = 10, **changes: object) -> Lesson:
    teacher, family = await _teacher(), await world.player("Maya Chen")
    made = await world.booked(family, await _session(teacher, **changes), method="cash")
    await db.db.query(
        "UPDATE bookings SET status = 'invited', payment_status = 'none', pay_method = NULL, card_timing = NULL,"
        " offer_expires_at = now() + interval '1 day' WHERE id = $1",
        [made["booking"]["id"]],
    )
    await _pack(teacher, family, left)
    return Lesson(api, teacher, family, await on_the_phone(family), made["booking"]["id"])


async def _offered(api: httpx.AsyncClient, left: int = 10) -> tuple[Lesson, str]:
    teacher = await _teacher()
    session_id = await _session(teacher)
    seat = await world.booked(await world.player("Seat Sam"), session_id, method="cash")
    family = await world.player("Maya Chen")
    made = await world.booked(family, session_id, method="cash")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [seat["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, session_id))
    await _pack(teacher, family, left)
    place = await request_cards.read_wait_place(db.db, made["booking"]["id"], "family")
    return Lesson(api, teacher, family, await on_the_phone(family), made["booking"]["id"]), place["version"]


async def _open_page(lesson: Lesson, path: str, body: dict | None = None) -> dict:
    opened = await lesson.ask(path, body)
    assert opened.status_code == 200 and opened.json()["checkoutUrl"], opened.text[:300]
    page = await lesson.page()
    assert page["status"] == "pending" and page["session"]
    return page


async def _nothing_is_charged(lesson: Lesson, page: dict) -> None:
    assert await charged_after_the_lessons([lesson.booking_id]) == []
    assert [p["id"] for p in await db.db.query("SELECT id FROM payments")] == [page["id"]]


async def _paid_with_a_lesson(lesson: Lesson, page: dict, asked: dict[str, list[str]]) -> None:
    assert await lesson.booking() == ("confirmed", "credit", None, None)
    assert asked == {"ended": [page["session"]], "captured": [], "released": []}
    assert await lesson.finish(page) in ("processed", "ignored")
    charge = page["purpose"] == "booking"
    assert (await lesson.page())["status"] == "canceled"
    assert asked == {"ended": [page["session"]], "captured": [], "released": [page["id"]] if charge else []}
    assert await lesson.booking() == ("confirmed", "credit", None, None)
    await _nothing_is_charged(lesson, page)
    assert asked["captured"] == [] and (await lesson.booking())[1] == "credit"
    assert await lesson.left() == 9
    seen = (await lesson.api.get(f"/v1/bookings/{lesson.booking_id}", headers=lesson.phone)).json()
    assert (seen["priceText"], seen["prepaidLessonsLeft"]) == ("$60 · Prepaid", 9)
    assert {k for k, v in seen.items() if v and any(word in k.lower() for word in ("pay", "charge", "owed", "due"))} == {"payFor"}
    ledger = (await lesson.api.get("/v1/money/ledger", headers=lesson.phone)).json()
    assert (ledger["pending"], ledger["completed"]) == ([], [])


@pytest.mark.parametrize("timing", ["at_booking", "after_session"])
async def test_a_lesson_on_an_invitation_ends_its_card_page(api: httpx.AsyncClient, asked: dict[str, list[str]], timing: str) -> None:
    lesson = await _invited(api, cardTiming=timing)
    page = await _open_page(lesson, "accept-invite", {"method": "card"})
    assert page["purpose"] == ("booking" if timing == "at_booking" else "card_setup")
    accepted = await lesson.ask("accept-invite", {"useCredit": True})
    assert (accepted.status_code, accepted.json()["checkoutUrl"]) == (200, None), accepted.text[:300]
    await _paid_with_a_lesson(lesson, page, asked)


async def test_a_lesson_on_an_offer_ends_its_card_page(api: httpx.AsyncClient, asked: dict[str, list[str]]) -> None:
    lesson, version = await _offered(api)
    page = await _open_page(lesson, "take-offer", {"version": version, "method": "card"})
    taken = await lesson.ask("take-offer", {"version": version, "useCredit": True})
    assert (taken.status_code, taken.json()["next"]) == (200, "confirmed"), taken.text[:300]
    await _paid_with_a_lesson(lesson, page, asked)


async def test_a_lesson_on_an_open_bill_ends_its_card_page(api: httpx.AsyncClient, asked: dict[str, list[str]]) -> None:
    teacher, family = await _teacher(), await world.player("Maya Chen")
    made = await world.booked(family, await _session(teacher), method="cash")
    await _pack(teacher, family, 10)
    lesson = Lesson(api, teacher, family, await on_the_phone(family), made["booking"]["id"])
    page = await _open_page(lesson, "pay-balance")
    used = await lesson.ask("use-prepaid")
    assert used.status_code == 200, used.text[:300]
    await _paid_with_a_lesson(lesson, page, asked)


async def test_without_a_lesson_left_the_card_page_stays_open(api: httpx.AsyncClient, asked: dict[str, list[str]]) -> None:
    lesson = await _invited(api, left=0)
    page = await _open_page(lesson, "accept-invite", {"method": "card"})
    assert refusal(await lesson.ask("accept-invite", {"useCredit": True})) == (409, "conflict", "prepaid_unavailable")
    assert ((await lesson.page())["status"], (await lesson.booking())[0], asked) == ("pending", "invited", {"ended": [], "captured": [], "released": []})
    assert await lesson.finish(page) == "processed"
    assert (await lesson.booking())[:2] == ("confirmed", "paid")
    assert asked == {"ended": [], "captured": [page["id"]], "released": []}


async def test_an_offer_and_a_bill_without_a_lesson_left_keep_their_page(api: httpx.AsyncClient, asked: dict[str, list[str]]) -> None:
    offered, version = await _offered(api, left=0)
    await _open_page(offered, "take-offer", {"version": version, "method": "card"})
    assert refusal(await offered.ask("take-offer", {"version": version, "useCredit": True}))[:2] == (409, "conflict")
    assert ((await offered.page())["status"], (await offered.booking())[0], asked["ended"]) == ("pending", "offered", [])
    teacher, family = offered.teacher, await world.player("Leo Park")
    made = await world.booked(family, await _session(teacher, startTime="20:00"), method="cash")
    await _pack(teacher, family, 0)
    bill = Lesson(api, teacher, family, await on_the_phone(family), made["booking"]["id"])
    await _open_page(bill, "pay-balance")
    assert refusal(await bill.ask("use-prepaid")) == (409, "conflict", "prepaid_unavailable")
    assert ((await bill.page())["status"], await bill.booking(), asked["ended"]) == ("pending", ("confirmed", "due", "cash", None), [])


@pytest.mark.parametrize("earlier", ["succeeded", "pending"])
async def test_an_earlier_payment_stops_the_lesson_even_beside_an_open_page(api: httpx.AsyncClient, asked: dict[str, list[str]], earlier: str) -> None:
    lesson = await _invited(api)
    page = await _open_page(lesson, "accept-invite", {"method": "card"})
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)"
        " VALUES ('pay_earlier', $1, $2, 'booking', $3, 6000, 'off_session', $4, 'dev', 'key_earlier')",
        [lesson.teacher["providerId"], lesson.family["userId"], lesson.booking_id, earlier],
    )
    assert refusal(await lesson.ask("accept-invite", {"useCredit": True})) == (409, "conflict", "payment_in_progress")
    [open_page] = await db.db.query("SELECT status FROM payments WHERE id = $1", [page["id"]])
    assert (open_page["status"], (await lesson.booking())[0], await lesson.left(), asked["ended"]) == ("pending", "invited", 10, [])


async def test_a_shared_payment_is_not_split_by_a_lesson(api: httpx.AsyncClient, asked: dict[str, list[str]]) -> None:
    lesson = await _invited(api)
    await db.db.query(
        "INSERT INTO orders (id, provider_id, payer_user_id, kind, request_id)"
        " SELECT 'ord_shared', provider_id, booked_by_user_id, 'booking', 'shared-0001' FROM bookings"
    )
    await db.db.query("UPDATE bookings SET order_id = 'ord_shared'")
    assert refusal(await lesson.ask("accept-invite", {"useCredit": True})) == (409, "conflict", "prepaid_not_eligible")
    assert ((await lesson.booking())[0], await lesson.left(), asked["ended"]) == ("invited", 10, [])


@pytest.mark.parametrize("timing", ["at_booking", "after_session"])
async def test_a_class_that_gets_free_ends_the_card_page_of_an_invitation(api: httpx.AsyncClient, asked: dict[str, list[str]], timing: str) -> None:
    lesson = await _invited(api, cardTiming=timing)
    page = await _open_page(lesson, "accept-invite", {"method": "card"})
    [row] = await db.db.query("SELECT offering_id AS id FROM bookings WHERE id = $1", [lesson.booking_id])
    free = {"priceCents": 0, "methods": [], "acceptsCredits": False}
    changed = await api.patch(f"/v1/coach/offerings/{row['id']}", headers=await on_the_phone(lesson.teacher), json=free)
    assert changed.is_success, changed.text[:300]
    assert asked == {"ended": [page["session"]], "captured": [], "released": []}
    assert (await lesson.page())["status"] == "canceled"
    assert await lesson.booking() == ("invited", "none", None, None)
    assert await lesson.finish(page) in ("processed", "ignored")
    charge = page["purpose"] == "booking"
    assert asked == {"ended": [page["session"]], "captured": [], "released": [page["id"]] if charge else []}
    assert await lesson.booking() == ("invited", "none", None, None)
    assert await lesson.finish(page) in ("processed", "ignored")
    assert await lesson.booking() == ("invited", "none", None, None)
    [card] = await db.db.query("SELECT count(*)::int AS n FROM payment_methods WHERE user_id = $1", [lesson.family["userId"]])
    assert card["n"] == (0 if charge else 1)
    taken = await lesson.ask("accept-invite")
    assert (taken.status_code, taken.json()["confirmed"], taken.json()["checkoutUrl"]) == (200, 1, None), taken.text[:300]
    assert await lesson.booking() == ("confirmed", "none", None, None)
    assert (await lesson.left(), asked["captured"]) == (10, [])
    await _nothing_is_charged(lesson, page)
