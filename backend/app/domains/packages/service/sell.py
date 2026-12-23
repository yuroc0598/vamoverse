from datetime import timedelta

from app.core import clock
from app.core.db import Db, tx
from app.core.errors import fail
from app.core.return_url import return_url
from app.core.text import split_words, trim
from app.domains.app_info.flags import report_v3_enabled
from app.domains.bookings.service.invite_texts import suggested_method
from app.domains.notifications.service.outbox import enqueue
from app.domains.packages.repo import packages as repo
from app.domains.packages.service.packages import activate_purchase, cancel_purchase, create_purchase, get_package, get_purchase, lock_package_for_sale
from app.domains.packages.types import PackageQuote, PurchaseAnswer, PurchaseDetail
from app.domains.payments.service.core import create_checkout_payment, open_checkout
from app.domains.payments.service.payhow import get_pay_how, pay_options_for
from app.domains.students.service.blocks import provider_display_name, provider_user_id, require_pair_bookable
from app.shared.format import format_money
from app.shared.types import PayMethod


def _first_name(name: str | None, fallback: str) -> str:
    words = split_words(trim(name or fallback))
    return words[0] if words else fallback


async def quote_package(db: Db, user_id: str, package_id: str) -> PackageQuote:
    pkg = await get_package(db, package_id)
    if pkg is None or not pkg["active"] or pkg["deletedAt"] is not None:
        raise fail.not_found("Package")
    how = await get_pay_how(db, pkg["providerId"])
    methods: list[PayMethod] = [c["value"] for c in how["methodChoices"] if c["allowed"]]
    takes_cards = any(c["value"] == "card" and c["allowed"] for c in how["methodChoices"])
    return {
        "package": {
            "id": pkg["id"],
            "name": pkg["name"],
            "credits": pkg["credits"],
            "priceCents": pkg["priceCents"],
            "durationMinutes": pkg["durationMinutes"],
            "kinds": pkg["kinds"],
            "validDays": pkg["validDays"],
        },
        "payOptions": pay_options_for(price_cents=pkg["priceCents"], methods=methods, takes_cards=takes_cards),
        "suggestedMethod": await suggested_method(db, methods, user_id=user_id, provider_id=pkg["providerId"]),
        "payHow": how,
    }


async def buy_package(db: Db, user_id: str, display_name: str, package_id: str, method: PayMethod | None, request_id: str | None) -> PurchaseAnswer:
    pay_method = method if method is not None else "card"
    async with tx() as t:
        pkg = await lock_package_for_sale(t, package_id)
        if pkg is None or not pkg["active"] or pkg["deletedAt"] is not None:
            raise fail.not_found("Package")
        if report_v3_enabled():
            await require_pair_bookable(t, user_id, await provider_user_id(t, pkg["providerId"]), await provider_display_name(t, pkg["providerId"]))
        if pay_method != "card":
            how = await get_pay_how(t, pkg["providerId"])
            if not any(c["value"] == pay_method and c["allowed"] for c in how["methodChoices"]):
                raise fail.bad_request("That way to pay isn’t offered here.", {"reason": "method_not_accepted"})
        duplicate = False
        if request_id is not None:
            dup = await repo.find_purchase_by_request(t, user_id, request_id)
            if dup is not None:
                duplicate = True
                purchase_id = dup["id"]
            else:
                purchase_id = await create_purchase(t, pkg, user_id, request_id)
        else:
            purchase_id = await create_purchase(t, pkg, user_id)
        await repo.set_pay_method(t, purchase_id, pay_method)
        if pay_method != "card":
            if not duplicate:
                coach_user_id = await provider_user_id(t, pkg["providerId"])
                await enqueue(
                    t,
                    {
                        "userId": coach_user_id,
                        "kind": "package.sold",
                        "title": f"Pack sold: {pkg['name']}",
                        "body": f"{display_name} chose {pkg['name']} ({format_money(pkg['priceCents'])} by {pay_method}). Confirm it in Money.",
                        "link": "/money",
                        "dedupeKey": f"pack.sold:{purchase_id}",
                    },
                )
            sold = {"pkg": pkg, "paymentId": None, "purchaseId": purchase_id, "duplicate": duplicate}
        else:
            pay = await repo.pending_checkout_payment(t, purchase_id)
            payment_id = (
                pay["id"]
                if pay is not None
                else await create_checkout_payment(
                    t,
                    {
                        "providerId": pkg["providerId"],
                        "payerUserId": user_id,
                        "purpose": "package",
                        "amountCents": pkg["priceCents"],
                        "packagePurchaseId": purchase_id,
                    },
                )
            )
            sold = {"pkg": pkg, "paymentId": payment_id, "purchaseId": purchase_id, "duplicate": duplicate}
    if sold["paymentId"] is None:
        first = _first_name(await repo.coach_name(db, sold["pkg"]["providerId"]), "Your coach")
        if sold["duplicate"]:
            message = f"Already recorded — {first} has your {sold['pkg']['name']} request."
        elif pay_method == "cash":
            message = f"Pay {first} at your next session."
        else:
            message = f"Thanks. {first} is told you sent {format_money(sold['pkg']['priceCents'])}."
        return {"purchase": {"id": sold["purchaseId"]}, "checkoutUrl": None, "message": message}
    url = await open_checkout(
        db,
        sold["paymentId"],
        description=f"{sold['pkg']['name']} ({sold['pkg']['credits']} credits)",
        success_url=return_url("/today?package=1", "paid"),
        cancel_url=return_url("/today", "cancelled"),
        expires_at=clock.now() + timedelta(hours=1),
    )
    return {"purchase": {"id": sold["purchaseId"]}, "checkoutUrl": url}


async def _pending_purchase(t: Db, provider_id: str, purchase_id: str) -> PurchaseDetail:
    row = await get_purchase(t, purchase_id)
    if row is None or row["providerId"] != provider_id:
        raise fail.not_found("Purchase")
    if row["status"] != "pending":
        raise fail.conflict("This purchase is already settled.", {"reason": "nothing_owed"})
    if not row["payMethod"] or row["payMethod"] == "card":
        raise fail.conflict("Card packs unlock through checkout.", {"reason": "card_purchase"})
    return row


async def confirm_purchase_paid(provider_id: str, purchase_id: str) -> PurchaseDetail:
    async with tx() as t:
        row = await _pending_purchase(t, provider_id, purchase_id)
        await activate_purchase(t, purchase_id)
        first = _first_name(row["providerName"], row["providerName"])
        await enqueue(
            t,
            {
                "userId": row["ownerUserId"],
                "kind": "payment.received",
                "title": f"Pack confirmed: {row['name']}",
                "link": "/money",
                "dedupeKey": f"pack.got:{purchase_id}",
                "body": f"{first} confirmed your {row['name']} — {row['creditsTotal']} lesson{'' if row['creditsTotal'] == 1 else 's'} unlocked.",
            },
        )
        purchase = await get_purchase(t, purchase_id)
        if purchase is None:
            raise RuntimeError("purchase just confirmed is missing")
    return purchase


async def cancel_purchase_unreceived(provider_id: str, purchase_id: str) -> PurchaseDetail:
    async with tx() as t:
        row = await _pending_purchase(t, provider_id, purchase_id)
        await cancel_purchase(t, purchase_id)
        first = _first_name(row["providerName"], row["providerName"])
        await enqueue(
            t,
            {
                "userId": row["ownerUserId"],
                "kind": "payment.canceled",
                "title": f"Pack purchase canceled: {row['name']}",
                "link": "/money",
                "dedupeKey": f"pack.not:{purchase_id}",
                "body": f"{first} says your {format_money(row['priceCents'])} never arrived, so the purchase was canceled."
                f" If you did send it, message {first}.",
            },
        )
        purchase = await get_purchase(t, purchase_id)
        if purchase is None:
            raise RuntimeError("purchase just canceled is missing")
    return purchase
