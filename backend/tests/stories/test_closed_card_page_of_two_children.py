from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world
from tests.api.people import on_the_phone
from tests.stories.after_lessons import charged_after_the_lessons
from tests.stories.conftest import keyed

CARD = {"id": "pm_two", "brand": "visa", "last4": "4242"}


class TwoChildren:
    def __init__(self, api: httpx.AsyncClient, coach: dict[str, str], dave: dict[str, str], user_id: str) -> None:
        self.api, self.coach, self.dave, self.user_id = api, coach, dave, user_id
        self.noah = self.leo = ""

    async def book(self, session_id: str, noah: str, leo: str) -> None:
        body = {"sessionId": session_id, "playerIds": [noah, leo], "method": "card"}
        made = await self.api.post("/v1/bookings", headers=keyed(self.dave), json=body)
        assert made.status_code == 201 and made.json()["checkoutUrl"], made.text[:300]
        self.noah, self.leo = [booking["id"] for booking in made.json()["bookings"]]

    async def statuses(self) -> tuple[str, str]:
        rows = await db.db.query("SELECT id, status FROM bookings WHERE id = ANY($1)", [[self.noah, self.leo]])
        by_id = {row["id"]: row["status"] for row in rows}
        return by_id[self.noah], by_id[self.leo]

    async def pages(self) -> list[Any]:
        return await db.db.query(
            "SELECT id, booking_id, checkout_lead_id AS lead, checkout_session_id AS session, status FROM payments ORDER BY created_at, id"
        )

    async def finish(self, lead: Any) -> str:
        event = {"type": "checkout.completed", "paymentId": lead["id"], "paymentIntentId": None, "card": CARD, "sessionId": lead["session"]}
        return await apply_processor_event(db.db, f"evt_{uuid4().hex}", event, "dev")

    async def save_card(self) -> Any:
        opened = await self.api.post(f"/v1/bookings/{self.leo}/checkout", headers=keyed(self.dave), json={})
        assert opened.status_code == 200 and opened.json()["checkoutUrl"], opened.text[:300]
        return [page for page in await self.pages() if page["session"] and page["status"] == "pending"][-1]

    async def cards(self) -> int:
        [row] = await db.db.query("SELECT count(*)::int AS n FROM payment_methods WHERE user_id = $1", [self.user_id])
        return row["n"]


@pytest.fixture
async def two(api: httpx.AsyncClient) -> TwoChildren:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_two' WHERE id = $1", [teacher["providerId"]]
    )
    dave = await world.player("Dave Kim")
    noah, leo = await world.junior(dave, "Noah Kim", 2015), await world.junior(dave, "Leo Kim", 2016)
    made = await world.lesson(teacher, kind="group", capacity=8, priceCents=3000, methods=["card"], audience="all", cardTiming="after_session")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    family = TwoChildren(api, await on_the_phone(teacher), await on_the_phone(dave), dave["userId"])
    await family.book(session["id"], noah["id"], leo["id"])
    return family


@pytest.mark.parametrize("who", ["family", "coach"])
@pytest.mark.parametrize("late", [0, 1, 2], ids=["never finished", "finished late", "finished late twice"])
async def test_the_other_child_can_still_save_a_card(two: TwoChildren, who: str, late: int) -> None:
    pages = await two.pages()
    [old] = [page for page in pages if page["session"]]
    assert ([page["status"] for page in pages], await two.statuses()) == (["pending", "pending"], ("held", "held"))
    [until] = await db.db.query("SELECT hold_expires_at FROM bookings WHERE id = $1", [two.leo])
    gone = await two.api.post(f"/v1/bookings/{two.noah}/cancel", headers=keyed(two.dave if who == "family" else two.coach), json={})
    assert gone.is_success, gone.text[:300]
    for _ in range(late):
        assert await two.finish(old) in ("processed", "ignored")
    assert await two.statuses() == ("cancelled", "held")
    assert {page["status"] for page in await two.pages()} == {"canceled"}
    assert await two.cards() == (1 if late else 0)
    [still] = await db.db.query("SELECT hold_expires_at FROM bookings WHERE id = $1", [two.leo])
    assert still == until
    fresh = await two.save_card()
    assert fresh["booking_id"] == two.leo and fresh["id"] != old["id"]
    assert await two.finish(fresh) in ("processed", "ignored")
    assert await two.statuses() == ("cancelled", "confirmed")
    assert await two.finish(old) in ("processed", "ignored")
    assert await two.statuses() == ("cancelled", "confirmed")
    assert await charged_after_the_lessons([two.noah, two.leo]) == [(two.leo, 3000)]


async def test_a_page_that_is_still_open_books_both_children_once(two: TwoChildren) -> None:
    [page] = [page for page in await two.pages() if page["session"]]
    again = await two.save_card()
    assert again["id"] == page["id"]
    for _ in range(2):
        assert await two.finish(page) in ("processed", "ignored")
        assert (await two.statuses(), await two.cards()) == (("confirmed", "confirmed"), 1)
    assert await charged_after_the_lessons([two.noah, two.leo]) == sorted([(two.noah, 3000), (two.leo, 3000)])


async def test_a_row_that_was_closed_alone_confirms_nothing(two: TwoChildren) -> None:
    [page] = [page for page in await two.pages() if page["session"]]
    await db.db.query("UPDATE payments SET status = 'canceled' WHERE booking_id = $1", [two.noah])
    assert await two.finish(page) in ("processed", "ignored")
    assert await two.statuses() == ("held", "confirmed")
    assert {row["booking_id"]: row["status"] for row in await two.pages()} == {two.noah: "canceled", two.leo: "succeeded"}
