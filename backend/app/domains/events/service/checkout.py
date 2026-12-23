from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.return_url import return_url
from app.domains.events.repo import checkout as repo
from app.domains.events.service.events import get_event_row
from app.domains.events.service.links import registration_path
from app.domains.events.service.registration_records import get_registration
from app.domains.payments.service.core import create_checkout_payment, expire_checkouts, open_checkout
from app.domains.payments.service.direct import sent_claim_of
from app.domains.payments.service.orders import cancel_order_checkouts, fee_shares, order_has_open_claim, players_text, reshare_order, reuse_group
from app.shared.fees import card_fee_now
from app.shared.names import first_name
from app.shared.wording import CLAIMS_COPY

if TYPE_CHECKING:
    pass

MIN_CHECKOUT_MS = 31 * 60_000

MAX_CHECKOUT_MS = 23 * 3_600_000


async def open_registration_checkout(db: Db, reg_id: str, payment_id: str, until: datetime | None) -> str:
    reg = await get_registration(db, reg_id)
    assert reg is not None
    event = await get_event_row(db, reg["eventId"])
    assert event is not None
    deadline = clock.ms(until) if until is not None else clock.ms(clock.now())
    now = clock.ms(clock.now())
    return await open_checkout(
        db,
        payment_id,
        description=f"{event['title']} · {reg['playerName']}",
        success_url=return_url(f"{registration_path(reg_id)}&paid=1", "paid"),
        cancel_url=return_url(f"{registration_path(reg_id)}&checkout=cancelled", "cancelled"),
        expires_at=clock.from_ms(min(now + MAX_CHECKOUT_MS, max(now + MIN_CHECKOUT_MS, deadline))),
    )


async def registration_checkout_url(db: Db, reg_id: str) -> str:
    async with tx() as t:
        reg = await get_registration(t, reg_id)
        if reg is None:
            raise fail.not_found("Sign-up")
        await t.query(repo.LOCK_EVENT, [reg["eventId"]])
        await t.query(repo.LOCK_ONE_REG, [reg_id])
        reg = await get_registration(t, reg_id)
        if reg is None:
            raise fail.not_found("Sign-up")
        if reg["status"] not in ("held", "offered") or reg["paymentStatus"] != "due":
            raise fail.conflict(
                "This sign-up is already confirmed." if reg["status"] == "confirmed" else "This sign-up can no longer be paid.", {"reason": "not_payable"}
            )
        row = await maybe_one(t, repo.REG_HOLD_OFFER, [reg_id])
        pending = await maybe_one(t, repo.PENDING_CHECKOUT, [reg_id, reg["priceCents"]])
        if pending is None:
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
        until = None
        if row:
            until = row["holdExpiresAt"] if row["holdExpiresAt"] is not None else row["offerExpiresAt"]
    return await open_registration_checkout(db, reg_id, pending["id"], until)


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
        if reg["status"] != "confirmed" or reg["paymentStatus"] not in ("due", "failed"):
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


async def registration_order_checkout_url(db: Db, order_id: str) -> str:
    stale: list[str] = []
    async with tx() as t:
        await t.query(repo.LOCK_ORDER_EVENTS, [order_id])
        regs = await t.query(repo.ORDER_REGS_LOCKED, [order_id])
        found = []
        for row in regs:
            reg = await get_registration(t, row["id"])
            if reg and reg["status"] in ("held", "offered") and reg["paymentStatus"] == "due":
                found.append(reg)
        if not found:
            raise fail.conflict("These spots can no longer be paid.", {"reason": "not_payable"})
        before = {row["id"]: row["fee"] if row["fee"] is not None else 0 for row in await t.query(repo.ORDER_FEE_SHARES, [[reg["id"] for reg in found]])}
        kept = await reuse_group(
            t, order_id, [{"id": reg["id"], "amountCents": reg["priceCents"], "feeCents": before.get(reg["id"], 0)} for reg in found], "registration_id"
        )
        if kept:
            live, ids = found, kept
        else:
            stale.extend(await cancel_order_checkouts(t, order_id))
            await reshare_order(t, order_id)
            after = {row["id"]: row["fee"] if row["fee"] is not None else 0 for row in await t.query(repo.ORDER_FEE_SHARES, [[reg["id"] for reg in found]])}
            live = found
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
    if stale:
        await expire_checkouts(stale)
    event = await get_event_row(db, live[0]["eventId"])
    assert event is not None
    row = await maybe_one(db, repo.ORDER_UNTIL, [live[0]["id"]])
    until = row["until"] if row and row["until"] is not None else None
    deadline = clock.ms(until) if until is not None else clock.ms(clock.now())
    now = clock.ms(clock.now())
    return await open_checkout(
        db,
        ids[0],
        description=f"{event['title']} · {players_text([reg['playerName'] for reg in live])}",
        success_url=return_url(f"{registration_path(live[0]['id'])}&paid=1", "paid"),
        cancel_url=return_url(f"{registration_path(live[0]['id'])}&checkout=cancelled", "cancelled"),
        expires_at=clock.from_ms(min(now + MAX_CHECKOUT_MS, max(now + MIN_CHECKOUT_MS, deadline))),
        items=[{"paymentId": ids[i], "name": f"{event['title']} · {reg['playerName']}"} for i, reg in enumerate(live)],
    )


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
                if (reg and reg["status"] == "confirmed" and reg["paymentStatus"] in ("due", "failed") and not reg["sentAt"])
                else 0
            )
            if reg and cents > 0:
                owing.append({"reg": reg, "cents": cents})
            elif reg and reg["sentAt"] and reg["status"] == "confirmed" and reg["paymentStatus"] in ("due", "failed"):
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
    return await open_checkout(
        db,
        ids[0],
        description=f"{event['title']} · {players_text([item['reg']['playerName'] for item in owing])}",
        success_url=return_url(f"{registration_path(owing[0]['reg']['id'])}&paid=1", "paid"),
        cancel_url=return_url(registration_path(owing[0]["reg"]["id"]), "cancelled"),
        expires_at=clock.from_ms(clock.ms(clock.now()) + MAX_CHECKOUT_MS),
        items=[{"paymentId": ids[i], "name": f"{event['title']} · {item['reg']['playerName']}"} for i, item in enumerate(owing)],
    )
