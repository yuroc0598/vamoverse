from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.return_url import return_url
from app.domains.events.repo import checkout as repo
from app.domains.events.service import capacity as capacity_svc
from app.domains.events.service import checkout_quote as checkout_quote_svc
from app.domains.events.service import held_reprice as reprice_svc
from app.domains.events.service.events import get_event_row
from app.domains.events.service.links import registration_path
from app.domains.events.service.registration_records import cancel_pending_checkouts, end_lost_hold, get_registration, held_invite_started, hold_lapsed
from app.domains.payments.service.core import cancel_open_checkouts, create_checkout_payment, expire_checkouts, open_checkout
from app.domains.payments.service.direct import sent_claim_of
from app.domains.payments.service.orders import cancel_order_checkouts, fee_shares, order_has_open_claim, players_text, reshare_order, reuse_group
from app.domains.payments.service.quote_core import build_money_quote
from app.shared.fees import card_fee_now
from app.shared.names import first_name
from app.shared.wording import CLAIMS_COPY

if TYPE_CHECKING:
    from app.domains.events.types import RegistrationRow, RepriceNotice

MIN_CHECKOUT_MS = 31 * 60_000

MAX_CHECKOUT_MS = 23 * 3_600_000


async def open_registration_checkout(db: Db, reg_id: str, payment_id: str, until: datetime | None) -> str:
    reg = await get_registration(db, reg_id)
    assert reg is not None
    event = await get_event_row(db, reg["eventId"])
    assert event is not None
    deadline = clock.ms(until) if until is not None else clock.ms(clock.now())
    now = clock.ms(clock.now())
    original = await checkout_quote_svc.build_checkout_quote_inputs(db, payment_id)
    return await open_checkout(
        db,
        payment_id,
        description=f"{event['title']} · {reg['playerName']}",
        success_url=return_url(f"{registration_path(reg_id)}&paid=1", "paid"),
        cancel_url=return_url(f"{registration_path(reg_id)}&checkout=cancelled", "cancelled"),
        expires_at=clock.from_ms(min(now + MAX_CHECKOUT_MS, max(now + MIN_CHECKOUT_MS, deadline))),
        quote=build_money_quote(original) if original else None,
    )


async def registration_checkout_url(db: Db, reg_id: str) -> tuple[str | None, RepriceNotice | None]:
    stale: list[str] = []
    stopped: str | None = None
    async with tx() as t:
        reg = await get_registration(t, reg_id)
        if reg is None:
            raise fail.not_found("Sign-up")
        await t.query(repo.LOCK_EVENT, [reg["eventId"]])
        await t.query(repo.LOCK_ONE_REG, [reg_id])
        reg = await get_registration(t, reg_id)
        if reg is None:
            raise fail.not_found("Sign-up")
        if reg["paymentStatus"] != "due" or (reg["status"] not in ("held", "offered") and not (reg["status"] == "late_cancelled" and reg["priceCents"] > 0)):
            raise fail.conflict(
                "This sign-up is already confirmed." if reg["status"] == "confirmed" else "This sign-up can no longer be paid.",
                {"reason": "not_payable", "registrationId": reg_id, "canJoin": reg["status"] == "expired"},
            )
        lapsed = hold_lapsed(reg) or await held_invite_started(t, reg)
        full = False
        if lapsed:
            stopped = await end_lost_hold(t, reg)
            stale.extend(await cancel_pending_checkouts(t, reg_id))
        elif reg["status"] != "late_cancelled" and not await capacity_svc.room_for_reg(t, reg):
            full = True
            stopped = await end_lost_hold(t, reg)
            stale.extend(await cancel_pending_checkouts(t, reg_id))
        notice = None
        row = None
        pending = None
        until = None
        if lapsed or full:
            pass
        else:
            notice = await reprice_svc.sync_held_price(t, reg_id)
            await reprice_svc.sync_held_terms(t, reg_id)
            if notice is None:
                row = await maybe_one(t, repo.REG_HOLD_OFFER, [reg_id])
                pending = await maybe_one(t, repo.PENDING_CHECKOUT, [reg_id, reg["priceCents"]])
            else:
                stale.extend(await cancel_open_checkouts(t, {"registrationId": reg_id}))
            if pending is None and notice is None:
                pending = {
                    "id": await create_checkout_payment(
                        t,
                        {
                            "providerId": reg["providerId"],
                            "payerUserId": reg["bookedByUserId"],
                            "purpose": "event",
                            "amountCents": reg["priceCents"],
                            "registrationId": reg_id,
                        },
                    )
                }
            if notice is None and row:
                until = row["holdExpiresAt"] if row["holdExpiresAt"] is not None else row["offerExpiresAt"]
    if stale:
        await expire_checkouts(stale)
    if lapsed:
        raise fail.conflict("This sign-up can no longer be paid.", {"reason": "not_payable", "registrationId": reg_id, "canJoin": stopped == "expired"})
    if full:
        raise fail.conflict(
            "The last spot was just taken. Nothing was booked or charged.",
            {"reason": "event_full", "registrationIds": [reg_id], "canJoin": stopped == "expired"},
        )
    if notice is not None:
        return None, notice
    assert pending is not None
    return await open_registration_checkout(db, reg_id, pending["id"], until), None


async def registration_balance_url(db: Db, reg_id: str) -> str:
    async with tx() as t:
        head = await get_registration(t, reg_id)
        if head is None:
            raise fail.not_found("Sign-up")
        await t.query(repo.LOCK_EVENT, [head["eventId"]])
        order_row = await maybe_one(t, repo.REG_ORDER_ID, [reg_id])
        order_id = order_row["orderId"] if order_row and order_row["orderId"] is not None else None
        if order_id:
            await t.query(repo.LOCK_ORDER_REGS, [order_id])
        else:
            await t.query(repo.LOCK_ONE_REG, [reg_id])
        reg = await get_registration(t, reg_id)
        if reg is None:
            raise fail.not_found("Sign-up")
        if (reg["status"] != "confirmed" and not (reg["status"] == "late_cancelled" and reg["priceCents"] > 0)) or reg["paymentStatus"] not in (
            "due",
            "failed",
        ):
            raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
        takes_cards = await maybe_one(t, repo.BALANCE_TAKES_CARDS, [reg["providerId"], reg["eventId"]])
        if takes_cards is None or not takes_cards["card"]:
            raise fail.bad_request("This doesn’t take cards. Pay the organizer another way.", {"reason": "method_not_accepted", "method": "card"})
        if not takes_cards["ok"]:
            raise fail.conflict("The organizer doesn’t take cards. Pay them another way.", {"reason": "coach_cannot_take_cards"})
        amount = reg["balanceDueCents"] if reg["balanceDueCents"] is not None else reg["priceCents"]
        if sent_claim_of(reg) or (order_id and await order_has_open_claim(t, "event_registrations", order_id)):
            raise fail.conflict(CLAIMS_COPY["waitingConfirm"].replace("{coach}", await organizer_first_name(t, reg["eventId"])), {"reason": "claim_pending"})
        pending = await maybe_one(t, repo.PENDING_CHECKOUT, [reg_id, amount])
        if pending is None:
            pending = {
                "id": await create_checkout_payment(
                    t,
                    {
                        "providerId": reg["providerId"],
                        "payerUserId": reg["bookedByUserId"],
                        "purpose": "event",
                        "amountCents": amount,
                        "registrationId": reg_id,
                        "processingFeeCents": card_fee_now(amount),
                    },
                )
            }
        pending_id = pending["id"]
    return await open_registration_checkout(db, reg_id, pending_id, None)


async def _payable_regs(t: Db, found: list[RegistrationRow], stale: list[str]) -> tuple[list[RegistrationRow], list[tuple[str, str]]]:
    payable = []
    dropped: list[tuple[str, str]] = []
    for reg in found:
        if hold_lapsed(reg) or await held_invite_started(t, reg) or (reg["status"] != "late_cancelled" and not await capacity_svc.room_for_reg(t, reg)):
            dropped.append((reg["id"], await end_lost_hold(t, reg)))
            stale.extend(await cancel_pending_checkouts(t, reg["id"]))
        else:
            payable.append(reg)
    return payable, dropped


async def _share_order_day_fees(t: Db, order_id: str, found: list[RegistrationRow]) -> None:
    from app.domains.events.service import spot_fees as spot_fees_svc
    from app.domains.payments.repo import orders as pay_orders_repo

    rows = [{"id": reg["id"], "eventId": reg["eventId"], "price": reg["priceCents"], "perDay": reg["perDayCents"], "dayIds": reg["dayIds"]} for reg in found]
    split = await spot_fees_svc.split_day_fees(t, rows)
    if not split:
        await reshare_order(t, order_id)
        return
    sums: dict[str, int] = {}
    for reg_id, _, share in split:
        sums[reg_id] = sums.get(reg_id, 0) + share
    for reg in found:
        await t.query(pay_orders_repo.reshare_update_sql("event_registrations"), [reg["id"], sums.get(reg["id"], 0)])


async def _order_payment_ids(t: Db, order_id: str, found: list[RegistrationRow], stale: list[str]) -> list[str]:
    from app.domains.events.service import spot_fees as spot_fees_svc

    rows = [{"id": reg["id"], "eventId": reg["eventId"], "price": reg["priceCents"], "perDay": reg["perDayCents"], "dayIds": reg["dayIds"]} for reg in found]
    fresh: dict[str, int] = {}
    for reg_id, _, share in await spot_fees_svc.split_day_fees(t, rows):
        fresh[reg_id] = fresh.get(reg_id, 0) + share
    shares = {row["id"]: row["fee"] if row["fee"] is not None else 0 for row in await t.query(repo.ORDER_FEE_SHARES, [[reg["id"] for reg in found]])}
    want = fresh or shares
    kept = await reuse_group(
        t, order_id, [{"id": reg["id"], "amountCents": reg["priceCents"], "feeCents": want.get(reg["id"], 0)} for reg in found], "registration_id"
    )
    if kept:
        return kept
    stale.extend(await cancel_order_checkouts(t, order_id))
    await _share_order_day_fees(t, order_id, found)
    after = {row["id"]: row["fee"] if row["fee"] is not None else 0 for row in await t.query(repo.ORDER_FEE_SHARES, [[reg["id"] for reg in found]])}
    ids = []
    for reg in found:
        ids.append(
            await create_checkout_payment(
                t,
                {
                    "providerId": reg["providerId"],
                    "payerUserId": reg["bookedByUserId"],
                    "purpose": "event",
                    "amountCents": reg["priceCents"],
                    "registrationId": reg["id"],
                    "orderId": order_id,
                    "processingFeeCents": after.get(reg["id"], 0),
                },
            )
        )
    return ids


async def registration_order_checkout_url(db: Db, order_id: str) -> tuple[str | None, RepriceNotice | None]:
    stale: list[str] = []
    async with tx() as t:
        await t.query(repo.LOCK_ORDER_EVENTS, [order_id])
        regs = await t.query(repo.ORDER_REGS_LOCKED, [order_id])
        found = []
        for row in regs:
            reg = await get_registration(t, row["id"])
            if (
                reg
                and reg["paymentStatus"] == "due"
                and (reg["status"] in ("held", "offered") or (reg["status"] == "late_cancelled" and reg["priceCents"] > 0))
            ):
                found.append(reg)
        if not found:
            raise fail.conflict("These spots can no longer be paid.", {"reason": "not_payable"})
        found, dropped = await _payable_regs(t, found, stale)
        empty = not found
        total: RepriceNotice | None = None
        if not empty:
            total, cancelled = await reprice_svc.sync_order_held(t, order_id, found)
            stale.extend(cancelled)
        if total is not None or empty:
            live, ids = [], []
        else:
            live = found
            ids = await _order_payment_ids(t, order_id, found, stale)
    if stale:
        await expire_checkouts(stale)
    if empty:
        raise fail.conflict(
            "The last spot was just taken. Nothing was booked or charged.",
            {"reason": "event_full", "registrationIds": [reg_id for reg_id, _ in dropped], "canJoin": any(s == "expired" for _, s in dropped)},
        )
    if total is not None:
        return None, total
    event = await get_event_row(db, live[0]["eventId"])
    assert event is not None
    row = await maybe_one(db, repo.ORDER_UNTIL, [live[0]["id"]])
    until = row["until"] if row and row["until"] is not None else None
    deadline = clock.ms(until) if until is not None else clock.ms(clock.now())
    now = clock.ms(clock.now())
    original = await checkout_quote_svc.build_checkout_quote_inputs(db, ids[0])
    return await open_checkout(
        db,
        ids[0],
        description=f"{event['title']} · {players_text([reg['playerName'] for reg in live])}",
        success_url=return_url(f"{registration_path(live[0]['id'])}&paid=1", "paid"),
        cancel_url=return_url(f"{registration_path(live[0]['id'])}&checkout=cancelled", "cancelled"),
        expires_at=clock.from_ms(min(now + MAX_CHECKOUT_MS, max(now + MIN_CHECKOUT_MS, deadline))),
        items=[{"paymentId": ids[i], "name": f"{event['title']} · {reg['playerName']}"} for i, reg in enumerate(live)],
        quote=build_money_quote(original) if original else None,
    ), None


async def organizer_first_name(db: Db, event_id: str) -> str:
    event = await get_event_row(db, event_id)
    name = event["creatorName"] if event else ""
    return first_name(name)


async def registration_order_balance_url(db: Db, order_id: str) -> str:
    async with tx() as t:
        await t.query(repo.LOCK_ORDER_EVENTS, [order_id])
        regs = await t.query(repo.ORDER_REGS_LOCKED, [order_id])
        owing: list[dict[str, Any]] = []
        claimed_event = None
        for row in regs:
            reg = await get_registration(t, row["id"])
            cents = (
                (reg["balanceDueCents"] if reg["balanceDueCents"] is not None else reg["priceCents"])
                if (
                    reg
                    and (reg["status"] == "confirmed" or (reg["status"] == "late_cancelled" and reg["priceCents"] > 0))
                    and reg["paymentStatus"] in ("due", "failed")
                    and not reg["sentAt"]
                )
                else 0
            )
            if reg and cents > 0:
                owing.append({"reg": reg, "cents": cents})
            elif reg and reg["sentAt"] and reg["status"] in ("confirmed", "late_cancelled") and reg["paymentStatus"] in ("due", "failed"):
                claimed_event = reg["eventId"]
        if claimed_event:
            raise fail.conflict(CLAIMS_COPY["waitingConfirm"].replace("{coach}", await organizer_first_name(t, claimed_event)), {"reason": "claim_pending"})
        if not owing:
            raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
        event = await get_event_row(t, owing[0]["reg"]["eventId"])
        assert event is not None
        takes_cards = await maybe_one(t, repo.PROVIDER_CHARGES, [event["creatorProviderId"]])
        if "card" not in event["methods"] or takes_cards is None or not takes_cards["ok"]:
            raise fail.conflict("The organizer doesn’t take cards. Pay them another way.", {"reason": "coach_cannot_take_cards"})
        shares = fee_shares([item["cents"] for item in owing])
        if all(item["cents"] == item["reg"]["priceCents"] for item in owing):
            from app.domains.events.service import spot_fees as spot_fees_svc

            rows = [
                {
                    "id": item["reg"]["id"],
                    "eventId": item["reg"]["eventId"],
                    "price": item["reg"]["priceCents"],
                    "perDay": item["reg"]["perDayCents"],
                    "dayIds": item["reg"]["dayIds"],
                }
                for item in owing
            ]
            split = await spot_fees_svc.split_day_fees(t, rows)
            if split:
                sums: dict[str, int] = {}
                for reg_id, _, share in split:
                    sums[reg_id] = sums.get(reg_id, 0) + share
                shares = [sums.get(item["reg"]["id"], share) for item, share in zip(owing, shares, strict=True)]
        await t.query(repo.CANCEL_GROUP_CHECKOUTS, [[item["reg"]["id"] for item in owing]])
        ids = []
        for i, item in enumerate(owing):
            ids.append(
                await create_checkout_payment(
                    t,
                    {
                        "providerId": item["reg"]["providerId"],
                        "payerUserId": item["reg"]["bookedByUserId"],
                        "purpose": "event",
                        "amountCents": item["cents"],
                        "registrationId": item["reg"]["id"],
                        "orderId": order_id,
                        "processingFeeCents": shares[i],
                    },
                )
            )
    original = await checkout_quote_svc.build_checkout_quote_inputs(db, ids[0])
    return await open_checkout(
        db,
        ids[0],
        description=f"{event['title']} · {players_text([item['reg']['playerName'] for item in owing])}",
        success_url=return_url(f"{registration_path(owing[0]['reg']['id'])}&paid=1", "paid"),
        cancel_url=return_url(registration_path(owing[0]["reg"]["id"]), "cancelled"),
        expires_at=clock.from_ms(clock.ms(clock.now()) + MAX_CHECKOUT_MS),
        items=[{"paymentId": ids[i], "name": f"{event['title']} · {item['reg']['playerName']}"} for i, item in enumerate(owing)],
        quote=build_money_quote(original) if original else None,
    )
