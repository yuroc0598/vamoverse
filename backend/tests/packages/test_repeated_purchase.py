import asyncio
from uuid import uuid4

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.packages.schemas import NewPackage
from app.domains.packages.service import packages
from app.domains.packages.service.sell import buy_package, cancel_purchase_unreceived, confirm_purchase_paid
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world


async def _shop() -> tuple[dict, dict, str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_again',"
        " venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    wish = {"name": "Eight privates", "credits": 8, "priceCents": 50000, "validDays": 90, "durationMinutes": 60, "kinds": ["private"]}
    pack = await packages.add_package(db.db, teacher["providerId"], NewPackage.model_validate(wish))
    return teacher, await world.player("Maya Chen"), pack["id"]


async def _ask(family: dict, pack_id: str, method: str | None, key: str, seen: int | None = 50000) -> dict:
    return await buy_package(db.db, family["userId"], family["displayName"], pack_id, method, key, seen_cents=seen)


async def _refused(family: dict, pack_id: str, method: str | None, key: str) -> tuple[str, str, str]:
    with pytest.raises(AppError) as error:
        await _ask(family, pack_id, method, key)
    return error.value.code, error.value.details["reason"], error.value.message


async def _kept(purchase_id: str) -> tuple:
    [row] = await db.db.query("SELECT name, price_cents, valid_days, pay_method, status FROM package_purchases WHERE id = $1", [purchase_id])
    return tuple(row.values())


async def _counts() -> tuple[int, int, int]:
    [row] = await db.db.query(
        "SELECT (SELECT count(*) FROM package_purchases) AS bought, (SELECT count(*) FROM payments) AS payments,"
        " (SELECT count(*) FROM notifications WHERE kind = 'package.sold') AS told"
    )
    return row["bought"], row["payments"], row["told"]


async def _pays(purchase_id: str) -> str:
    [payment] = await db.db.query("SELECT id, checkout_session_id AS session FROM payments WHERE package_purchase_id = $1", [purchase_id])
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": f"pi_dev_{payment['id']}",
        "card": {"id": "pm_x", "brand": "visa", "last4": "4242"},
        "sessionId": payment["session"],
    }
    return await apply_processor_event(db.db, f"evt_{uuid4().hex}", event, "dev")


@pytest.mark.parametrize("confirmed", [False, True])
async def test_a_repeated_venmo_purchase_changes_nothing(database: db.Db, confirmed: bool) -> None:
    teacher, family, pack_id = await _shop()
    first = await _ask(family, pack_id, "venmo", "again-0001")
    if confirmed:
        await confirm_purchase_paid(teacher["providerId"], first["purchase"]["id"])
    await database.query("UPDATE packages SET name = 'Ten privates', price_cents = 60000, valid_days = 7 WHERE id = $1", [pack_id])
    second = await _ask(family, pack_id, "venmo", "again-0001")
    assert second == {
        "purchase": first["purchase"],
        "checkoutUrl": None,
        "message": "Already recorded — Alex has your Eight privates request.",
    }
    assert await _kept(first["purchase"]["id"]) == ("Eight privates", 50000, 90, "venmo", "active" if confirmed else "pending")
    assert await _counts() == (1, 0, 1)


async def test_a_repeated_purchase_is_answered_after_the_pack_went_off_sale(database: db.Db) -> None:
    _, family, pack_id = await _shop()
    first = await _ask(family, pack_id, "cash", "again-0002")
    await database.query("UPDATE packages SET active = false, deleted_at = now() WHERE id = $1", [pack_id])
    assert (await _ask(family, pack_id, "cash", "again-0002"))["purchase"] == first["purchase"]
    assert await _counts() == (1, 0, 1)


async def test_a_purchase_that_never_arrived_is_not_called_recorded(database: db.Db) -> None:
    teacher, family, pack_id = await _shop()
    first = await _ask(family, pack_id, "venmo", "again-0010")
    await cancel_purchase_unreceived(teacher["providerId"], first["purchase"]["id"])
    assert await _refused(family, pack_id, "venmo", "again-0010") == ("conflict", "nothing_payable", "This can no longer be paid.")
    assert await _kept(first["purchase"]["id"]) == ("Eight privates", 50000, 90, "venmo", "canceled")
    assert await _counts() == (1, 0, 1)


@pytest.mark.parametrize("first,then", [("venmo", "zelle"), ("venmo", "card"), ("cash", None), ("card", "venmo"), (None, "cash")])
async def test_the_same_request_never_moves_to_another_way_to_pay(database: db.Db, first: str | None, then: str | None) -> None:
    _, family, pack_id = await _shop()
    bought = await _ask(family, pack_id, first, "again-0003")
    before = await _kept(bought["purchase"]["id"]), await _counts()
    assert await _refused(family, pack_id, then, "again-0003") == (
        "conflict",
        "key_reused",
        "You already started this with another pack or another way to pay. Check Money before you try again.",
    )
    assert (await _kept(bought["purchase"]["id"]), await _counts()) == before


async def test_the_same_request_never_moves_to_another_pack(database: db.Db) -> None:
    teacher, family, pack_id = await _shop()
    other = await packages.add_package(
        db.db, teacher["providerId"], NewPackage.model_validate({"name": "Group pack", "credits": 4, "priceCents": 8000, "kinds": ["group"]})
    )
    await _ask(family, pack_id, "venmo", "again-0004")
    assert (await _refused(family, other["id"], "venmo", "again-0004"))[:2] == ("conflict", "key_reused")
    assert await _counts() == (1, 0, 1)


async def test_a_repeated_card_purchase_opens_the_same_page(database: db.Db) -> None:
    _, family, pack_id = await _shop()
    first = await _ask(family, pack_id, "card", "again-0005")
    await database.query("UPDATE packages SET name = 'Ten privates' WHERE id = $1", [pack_id])
    assert await _ask(family, pack_id, None, "again-0005") == first
    assert await _counts() == (1, 1, 0)
    assert await _pays(first["purchase"]["id"]) == "processed"
    paid = await _ask(family, pack_id, "card", "again-0005")
    assert paid == {"purchase": first["purchase"], "checkoutUrl": None, "message": "Already paid. Eight privates is ready to use."}
    assert await _kept(first["purchase"]["id"]) == ("Eight privates", 50000, 90, "card", "active")
    [payment] = await database.query("SELECT status, amount_cents FROM payments")
    assert (payment["status"], payment["amount_cents"]) == ("succeeded", 50000)


@pytest.mark.parametrize(
    "change,said",
    [
        ("price_cents = 60000", "Eight privates now costs $600, not $500. Nothing was bought."),
        ("price_cents = 40000", "Eight privates now costs $400, not $500. Nothing was bought."),
        ("valid_days = 7", "Eight privates has changed since you opened it. Nothing was bought."),
        ("valid_days = NULL", "Eight privates has changed since you opened it. Nothing was bought."),
        ("credits = 6", "Eight privates has changed since you opened it. Nothing was bought."),
        ("duration_minutes = 90", "Eight privates has changed since you opened it. Nothing was bought."),
    ],
)
async def test_a_repeated_card_purchase_stops_after_an_edit(database: db.Db, change: str, said: str) -> None:
    _, family, pack_id = await _shop()
    first = await _ask(family, pack_id, "card", "again-0006")
    await database.query(f"UPDATE packages SET {change} WHERE id = $1", [pack_id])
    assert await _refused(family, pack_id, "card", "again-0006") == ("conflict", "amount_changed", said)
    assert await _counts() == (1, 1, 0)
    assert await _kept(first["purchase"]["id"]) == ("Eight privates", 50000, 90, "card", "pending")
    assert await _pays(first["purchase"]["id"]) == "processed"
    [payment] = await database.query("SELECT status, amount_cents FROM payments")
    assert (payment["status"], payment["amount_cents"]) == ("canceled", 50000)


async def test_a_card_page_that_ended_is_never_charged_again(database: db.Db) -> None:
    _, family, pack_id = await _shop()
    first = await _ask(family, pack_id, "card", "again-0007")
    await database.query("UPDATE payments SET status = 'canceled'")
    assert (await _refused(family, pack_id, "card", "again-0007"))[:2] == ("conflict", "nothing_payable")
    assert await _counts() == (1, 1, 0)
    fresh = await _ask(family, pack_id, "card", "again-0008")
    assert fresh["checkoutUrl"] and fresh["purchase"] != first["purchase"]


@pytest.mark.parametrize("method", ["venmo", "card"])
async def test_two_taps_at_once_buy_a_single_pack(database: db.Db, method: str) -> None:
    _, family, pack_id = await _shop()
    answers = await asyncio.gather(*(_ask(family, pack_id, method, "again-0009") for _ in range(4)))
    assert len({a["purchase"]["id"] for a in answers}) == 1
    assert len({a["checkoutUrl"] for a in answers}) == 1
    assert await _counts() == ((1, 1, 0) if method == "card" else (1, 0, 1))
