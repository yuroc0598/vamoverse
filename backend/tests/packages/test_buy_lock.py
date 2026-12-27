import asyncio
import os

import pytest
from psycopg import AsyncConnection, AsyncRawCursor
from psycopg.rows import dict_row

from app.core import db
from app.core.db import Transaction, conninfo
from app.core.errors import AppError
from app.domains.app_info.flags import report_v3_enabled
from app.domains.packages.schemas import NewPackage
from app.domains.packages.service import checkout_quote as checkout_quote_svc
from app.domains.packages.service import packages
from app.domains.packages.service.sell import buy_package, confirm_purchase_paid
from app.domains.payments.service.processor import get_processor
from app.domains.payments.service.quote_core import check_money_quote
from app.domains.settlement.service.settlement import apply_processor_event
from app.domains.students.service.blocks import block_user, provider_user_id
from tests import world


async def _pack(coach: dict) -> dict:
    assert coach["providerId"] is not None
    return await packages.add_package(
        db.db, coach["providerId"], NewPackage.model_validate({"name": "Group pack", "credits": 4, "priceCents": 8000, "kinds": ["group"]})
    )


async def test_pack_checkout_returns_to_coach_sheet(database: db.Db, monkeypatch) -> None:
    from app.domains.packages.service import sell as sell_svc

    coach = await world.coach()
    await database.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test', slug = 'alex-rivera' WHERE id = $1",
        [coach["providerId"]],
    )
    player = await world.player()
    pack = await _pack(coach)
    seen: dict[str, str] = {}

    async def _open(db, payment_id, **kw) -> str:
        seen["success"] = kw["success_url"]
        seen["cancel"] = kw["cancel_url"]
        return "http://check.out/sess"

    monkeypatch.setattr(sell_svc, "open_checkout", _open)
    sold = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "card", None)
    assert sold["checkoutUrl"] == "http://check.out/sess"
    assert "status=paid" in seen["success"] and "alex-rivera" in seen["success"] and "pack%3D" in seen["success"]
    assert "status=cancelled" in seen["cancel"] and "pack" in seen["cancel"] and "payment" in seen["cancel"]


async def test_second_card_buy_closes_first_unpaid(database: db.Db) -> None:
    coach = await world.coach()
    await database.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]]
    )
    player = await world.player()
    pack = await _pack(coach)
    first = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "card", "a1b2c3d4e5f647589876543210fedcba1")
    assert first["checkoutUrl"]
    second = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "card", "b1b2c3d4e5f647589876543210fedcba2")
    assert second["checkoutUrl"]
    [old] = await database.query("SELECT status FROM package_purchases WHERE id = $1", [first["purchase"]["id"]])
    assert old["status"] == "canceled"
    assert await database.query("SELECT id FROM payments WHERE package_purchase_id = $1 AND status = 'pending'", [first["purchase"]["id"]]) == []
    [new] = await database.query("SELECT status FROM package_purchases WHERE id = $1", [second["purchase"]["id"]])
    assert new["status"] == "pending"


async def test_buy_after_hide_is_not_found(database: db.Db) -> None:
    coach = await world.coach()
    player = await world.player()
    pack = await _pack(coach)
    await database.query("UPDATE packages SET active = false WHERE id = $1", [pack["id"]])
    with pytest.raises(AppError) as error:
        await buy_package(db.db, player["userId"], player["displayName"], pack["id"], None, None)
    assert error.value.code == "not_found"
    assert await database.query("SELECT id FROM package_purchases WHERE package_id = $1", [pack["id"]]) == []


async def test_buy_uses_terms_changed_before_it(database: db.Db) -> None:
    coach = await world.coach()
    player = await world.player()
    pack = await _pack(coach)
    await database.query("UPDATE packages SET credits = 6, price_cents = 9500 WHERE id = $1", [pack["id"]])
    purchase = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "cash", None)
    [row] = await database.query("SELECT credits_total FROM package_purchases WHERE id = $1", [purchase["purchase"]["id"]])
    assert row["credits_total"] == 6


async def test_buy_holds_the_package_row_while_it_runs(database: db.Db) -> None:
    coach = await world.coach()
    pack = await _pack(coach)
    buyer = await AsyncConnection.connect(conninfo(os.environ["DATABASE_URL"]), cursor_factory=AsyncRawCursor, row_factory=dict_row)
    hider = await AsyncConnection.connect(conninfo(os.environ["DATABASE_URL"]), cursor_factory=AsyncRawCursor, row_factory=dict_row)
    async with buyer, hider:
        await buyer.execute("BEGIN")
        locked = await packages.lock_package_for_sale(Transaction(buyer), pack["id"])
        assert locked is not None and locked["active"]

        async def hide() -> None:
            await hider.execute("BEGIN")
            await hider.execute("UPDATE packages SET active = false WHERE id = $1", [pack["id"]])
            await hider.execute("COMMIT")

        hide_task = asyncio.create_task(hide())
        try:
            for _ in range(300):
                await asyncio.sleep(0.1)
                waiting = await database.query("SELECT count(*) AS n FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND wait_event_type = 'Lock'")
                if waiting[0]["n"] > 0:
                    break
            else:
                raise AssertionError("hide UPDATE was not blocked by the buy lock")
        finally:
            await buyer.execute("COMMIT")
        await asyncio.wait_for(hide_task, 30)
        [row] = await database.query("SELECT active FROM packages WHERE id = $1", [pack["id"]])
        assert row["active"] is False


async def test_card_checkout_stores_a_quote_price_change_releases(database: db.Db, monkeypatch) -> None:
    coach = await world.coach()
    await database.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]]
    )
    player = await world.player()
    pack = await _pack(coach)
    sold = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "card", None)
    assert sold["checkoutUrl"]
    [payment] = await database.query("SELECT id, quote_version, quote_snapshot FROM payments WHERE package_purchase_id = $1", [sold["purchase"]["id"]])
    assert payment["quote_version"]
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is True
    await database.query("UPDATE packages SET price_cents = 9000 WHERE id = $1", [pack["id"]])
    moved = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert moved is not None
    assert check_money_quote(stored, moved)["ok"] is False
    calls: dict[str, list[str]] = {"captured": [], "released": []}
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        calls["captured"].append(payment_id)

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        calls["released"].append(payment_id)

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": f"pi_dev_{payment['id']}",
        "card": {"id": "pm_x", "brand": "visa", "last4": "4242"},
    }
    assert await apply_processor_event(database, "evt_pack_price", event, "dev") == "processed"
    [row] = await database.query("SELECT status FROM payments WHERE id = $1", [payment["id"]])
    assert row["status"] == "canceled"
    assert calls == {"captured": [], "released": [payment["id"]]}


async def test_pack_taken_off_releases(database: db.Db, monkeypatch) -> None:
    coach = await world.coach()
    await database.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]]
    )
    player = await world.player()
    pack = await _pack(coach)
    sold = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "card", None)
    assert sold["checkoutUrl"]
    [payment] = await database.query("SELECT id FROM payments WHERE package_purchase_id = $1", [sold["purchase"]["id"]])
    await database.query("UPDATE packages SET active = false WHERE id = $1", [pack["id"]])
    assert await checkout_quote_svc.current_quote_for(database, payment["id"]) is None
    calls: dict[str, list[str]] = {"captured": [], "released": []}
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        calls["captured"].append(payment_id)

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        calls["released"].append(payment_id)

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_packoff",
        "card": {"id": "pm_x", "brand": "visa", "last4": "4242"},
    }
    assert await apply_processor_event(database, "evt_pack_off", event, "dev") == "processed"
    [row] = await database.query("SELECT status, quote_outcome AS outcome FROM payments WHERE id = $1", [payment["id"]])
    assert row["status"] == "canceled"
    assert row["outcome"] == {"ok": False, "reason": "unverifiable", "current": None}
    assert calls == {"captured": [], "released": [payment["id"]]}


async def test_pack_sale_blocked_after_open_releases(database: db.Db, monkeypatch) -> None:

    coach = await world.coach()
    await database.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]]
    )
    player = await world.player()
    pack = await _pack(coach)
    sold = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "card", None)
    assert sold["checkoutUrl"]
    [payment] = await database.query("SELECT id FROM payments WHERE package_purchase_id = $1", [sold["purchase"]["id"]])
    assert await checkout_quote_svc.current_quote_for(database, payment["id"]) is not None
    await block_user(database, await provider_user_id(database, coach["providerId"]), player["userId"])
    if not report_v3_enabled():
        pytest.skip("pair blocks need report v3")
    assert await checkout_quote_svc.current_quote_for(database, payment["id"]) is None


async def test_pack_terms_change_after_open_releases(database: db.Db, monkeypatch) -> None:
    coach = await world.coach()
    await database.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]]
    )
    player = await world.player()
    pack = await _pack(coach)
    sold = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "card", None)
    assert sold["checkoutUrl"]
    [payment] = await database.query("SELECT id, quote_version, quote_snapshot FROM payments WHERE package_purchase_id = $1", [sold["purchase"]["id"]])
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    await database.query("UPDATE packages SET valid_days = 30 WHERE id = $1", [pack["id"]])
    moved = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert moved is not None
    assert check_money_quote(stored, moved)["ok"] is False
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        return None

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        return None

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_pterms",
        "card": {"id": "pm_x", "brand": "visa", "last4": "4242"},
    }
    assert await apply_processor_event(database, "evt_pterms", event, "dev") == "processed"
    [row] = await database.query("SELECT status, quote_outcome AS outcome FROM payments WHERE id = $1", [payment["id"]])
    assert row["status"] == "canceled"
    assert row["outcome"]["reason"] == "terms_changed"


async def test_stopped_price_lines_on_pending_purchases(database: db.Db, monkeypatch) -> None:
    coach = await world.coach()
    await database.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]]
    )
    player = await world.player()
    pack = await _pack(coach)
    sold = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "card", None)
    assert sold["checkoutUrl"]
    [payment] = await database.query("SELECT id FROM payments WHERE package_purchase_id = $1", [sold["purchase"]["id"]])
    await database.query("UPDATE packages SET price_cents = 9000 WHERE id = $1", [pack["id"]])
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        return None

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        return None

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_pstop",
        "card": {"id": "pm_x", "brand": "visa", "last4": "4242"},
    }
    assert await apply_processor_event(database, "evt_pstop", event, "dev") == "processed"
    [pending] = await packages.pending_purchases(database, player["userId"])
    stopped = pending["paymentStopped"]
    assert stopped is not None
    assert stopped["reason"] == "refund_changed"
    assert stopped["lines"] == ["Group pack now cost $90, not $80.", "Nothing was charged."]
    assert (stopped["oldTotalCents"], stopped["newTotalCents"]) == (8000, 9000)


async def _thread_bodies(database: db.Db, provider_id: str, user_id: str) -> list[tuple]:
    [thread] = await database.query("SELECT id FROM conversations WHERE kind = 'direct' AND provider_id = $1 AND direct_user_id = $2", [provider_id, user_id])
    rows = await database.query("SELECT audience, body FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread["id"]])
    return [(r["audience"], r["body"]) for r in rows]


async def test_card_pack_posts_bought_line_on_activation(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await world.coach()
    await database.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]]
    )
    player = await world.player("Maya Buyer")
    pack = await _pack(coach)
    sold = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "card", None)
    assert sold["checkoutUrl"]
    [payment] = await database.query("SELECT id, checkout_session_id FROM payments WHERE package_purchase_id = $1", [sold["purchase"]["id"]])
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        return None

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        return None

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_packchat",
        "card": {"id": "pm_x", "brand": "visa", "last4": "4242"},
        "sessionId": payment["checkout_session_id"],
    }
    assert await apply_processor_event(database, "evt_packchat", event, "dev") == "processed"
    bodies = await _thread_bodies(database, coach["providerId"], player["userId"])
    assert ("coach", "Maya bought Group pack.") in bodies
    assert ("others", "You bought Group pack.") in bodies


async def test_cash_pack_posts_bought_cash_line_on_buy(database: db.Db) -> None:
    coach = await world.coach()
    assert coach["providerId"] is not None
    player = await world.player("Maya Buyer")
    pack = await _pack(coach)
    sold = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "cash", None)
    bought = await _thread_bodies(database, coach["providerId"], player["userId"])
    assert ("coach", "Maya bought Group pack and pays $80 in cash.") in bought
    assert all("got $" not in body for _, body in bought)
    await confirm_purchase_paid(coach["providerId"], sold["purchase"]["id"])
    bodies = await _thread_bodies(database, coach["providerId"], player["userId"])
    assert ("coach", "You got $80 from Maya for Group pack (4 lessons).") in bodies
