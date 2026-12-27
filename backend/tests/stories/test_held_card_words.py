from typing import Any

import httpx
import pytest

from app.core import db
from app.domains.payments.service import core as pay_core
from app.shared.format_money import format_money
from tests import world
from tests.stories.conftest import keyed
from tests.stories.test_move_requests import _coach, _family, _session_ids
from tests.stories.test_offered_buttons_work import _press

WAYS = [("at_booking", 100, "booking"), ("day_before", 100, "card_setup"), ("day_before", 5, "booking"), ("after_session", 100, "card_setup")]


async def _held(api: httpx.AsyncClient, timing: str, hours: int, kind: str, children: int) -> dict[str, str]:
    teacher, coach = await _coach(api)
    lesson = await world.lesson(
        teacher, kind=kind, capacity=6 if kind == "group" else 1, priceCents=6000, methods=["card", "cash"], audience="all", startTime="18:00"
    )
    offering_id = lesson["offering"]["id"]
    timed = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=keyed(coach), json={"cardTiming": timing})
    assert timed.is_success, timed.text[:300]
    session_id = (await _session_ids(offering_id))[0]
    _, parent, noah, leo = await _family(api)
    await db.db.query(
        "UPDATE sessions SET starts_at = now() + make_interval(hours => $2), ends_at = now() + make_interval(hours => $2 + 1) WHERE id = $1",
        [session_id, hours],
    )
    made = await api.post("/v1/bookings", headers=keyed(parent), json={"sessionId": session_id, "playerIds": [noah, leo][:children], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    return parent


async def _says_what_the_tap_does(api: httpx.AsyncClient, parent: dict[str, str]) -> str:
    cards = [card for card in (await api.get("/v1/todo/thread", headers=parent)).json()["open"] if card["kind"] == "pay"]
    money = (await api.get("/v1/money/ledger", headers=parent)).json()["pending"]
    [pay] = [action for action in cards[0]["actions"] if action["key"] == "pay"]
    opened = await _press(api, parent, pay)
    assert opened.is_success, opened.text[:300]
    pages = await db.db.query("SELECT purpose, amount_cents + processing_fee_cents AS cents FROM payments WHERE status = 'pending'")
    [purpose] = {page["purpose"] for page in pages}
    asked = sum(page["cents"] for page in pages)
    if purpose == "card_setup":
        assert (pay["label"], cards[0]["amount"]["text"], money) == ("Save card", "", [])
        assert "Nothing is charged now" in cards[0]["detail"]
    else:
        assert (pay["label"], cards[0]["amount"]["text"], [-row["amountCents"] for row in money]) == ("Pay", format_money(asked), [asked])
    return purpose


@pytest.mark.parametrize("kind", ["group", "private", "hitting"])
@pytest.mark.parametrize(("timing", "hours", "opens"), WAYS)
async def test_a_held_spot_says_what_the_tap_opens(api: httpx.AsyncClient, database: db.Db, timing: str, hours: int, opens: str, kind: str) -> None:
    parent = await _held(api, timing, hours, kind, 1)
    assert await _says_what_the_tap_does(api, parent) == opens
    await db.db.query("UPDATE payments SET status = 'canceled' WHERE status = 'pending'")
    await _says_what_the_tap_does(api, parent)


@pytest.mark.parametrize(("timing", "hours", "opens"), WAYS)
async def test_two_held_spots_say_what_the_tap_opens(api: httpx.AsyncClient, database: db.Db, timing: str, hours: int, opens: str) -> None:
    parent = await _held(api, timing, hours, "group", 2)
    for _ in range(2):
        await _says_what_the_tap_does(api, parent)
        await db.db.query("UPDATE payments SET status = 'canceled' WHERE status = 'pending'")


@pytest.fixture
def opened(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    seen: list[dict[str, Any]] = []
    real = pay_core.get_processor

    async def listening() -> Any:
        processor = await real()
        send = processor.create_checkout

        async def create_checkout(request: dict[str, Any]) -> Any:
            seen.append(request)
            return await send(request)

        monkeypatch.setattr(processor, "create_checkout", create_checkout, raising=False)
        return processor

    monkeypatch.setattr(pay_core, "get_processor", listening)
    return seen


@pytest.mark.parametrize("children", [1, 2])
@pytest.mark.parametrize(("timing", "hours", "opens"), WAYS)
async def test_the_payment_page_says_what_it_charges(
    api: httpx.AsyncClient, database: db.Db, opened: list[dict[str, Any]], timing: str, hours: int, opens: str, children: int
) -> None:
    parent = await _held(api, timing, hours, "group", children)
    page = opened[-1]
    asked = page["amountCents"] + page["processingFeeCents"]
    assert (page["mode"], asked > 0) == (("payment", True) if opens == "booking" else ("setup", False))
    later = "Nothing is charged now" in page["description"] or "Your card is charged " in page["description"]
    assert later == (opens == "card_setup"), page["description"]
    assert ("status=card_saved" in page["successUrl"], "saved%3D1" in page["successUrl"]) == ((True, True) if opens == "card_setup" else (False, False))
    [booking] = await db.db.query("SELECT id FROM bookings ORDER BY order_position, player_name DESC LIMIT 1")
    shown = (await api.get(f"/v1/bookings/{booking['id']}", headers=parent)).json()
    assert shown["headline"]["title"] == ("Save a card to confirm" if opens == "card_setup" else "Finish paying to confirm")
    assert shown["hold"]["payLabel"] == ("Save card" if opens == "card_setup" else "Pay")
