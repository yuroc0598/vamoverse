import hashlib
import json
from dataclasses import dataclass, field
from datetime import timedelta

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.return_url import return_url
from app.core.text import split_words, trim
from app.domains.app_info.flags import report_v3_enabled
from app.domains.bookings.service.invite_texts import suggested_method
from app.domains.chat.service import threads, updates
from app.domains.notifications.service.outbox import enqueue
from app.domains.packages.repo import packages as repo
from app.domains.packages.service import checkout_quote as checkout_quote_svc
from app.domains.packages.service.packages import (
    activate_purchase,
    cancel_purchase,
    create_purchase,
    get_package,
    get_purchase,
    lock_package_for_sale,
    post_pack_bought_cash,
)
from app.domains.packages.types import Package, PackageQuote, PurchaseAnswer, PurchaseDetail, RecordedPurchase
from app.domains.payments.service.core import create_checkout_payment, expire_checkouts, open_checkout
from app.domains.payments.service.payhow import get_pay_how, pay_options_for
from app.domains.payments.service.quote_core import build_money_quote
from app.domains.students.service.blocks import provider_display_name, provider_user_id, require_pair_bookable
from app.shared.format import format_money
from app.shared.types import PayMethod


def _first_name(name: str | None, fallback: str) -> str:
    words = split_words(trim(name or fallback))
    return words[0] if words else fallback


def terms_version(pkg: Package) -> str:
    terms = [pkg["name"], pkg["credits"], pkg["priceCents"], pkg["validDays"], pkg["durationMinutes"], sorted(pkg["kinds"])]
    return hashlib.sha256(json.dumps(terms).encode()).hexdigest()[:16]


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
        "version": terms_version(pkg),
        "payOptions": pay_options_for(price_cents=pkg["priceCents"], methods=methods, takes_cards=takes_cards),
        "suggestedMethod": await suggested_method(db, methods, user_id=user_id, provider_id=pkg["providerId"]),
        "payHow": how,
    }


async def _close_older_card_purchases(t: Db, user_id: str, package_id: str, purchase_id: str) -> list[str]:
    sessions: list[str] = []
    for old in await repo.older_open_card_purchases(t, user_id, package_id, purchase_id):
        await repo.cancel_purchase(t, old["id"])
        await repo.cancel_purchase_payments(t, old["id"])
        if old["session"]:
            sessions.append(old["session"])
    return sessions


async def _sold_outside(t: Db, pkg: Package, display_name: str, purchase_id: str, pay_method: str) -> None:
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
    if pay_method == "cash":
        await post_pack_bought_cash(t, purchase_id)


@dataclass
class _Sale:
    purchase_id: str
    provider_id: str
    name: str
    credits: int
    price_cents: int
    repeated: bool = False
    payment_id: str | None = None
    close_sessions: list[str] = field(default_factory=list)


async def _offered_package(t: Db, package_id: str) -> Package:
    pkg = await lock_package_for_sale(t, package_id)
    if pkg is None or not pkg["active"] or pkg["deletedAt"] is not None:
        raise fail.not_found("Package")
    return pkg


def _refuse_new_price(pkg: Package, seen_cents: int) -> None:
    if seen_cents != pkg["priceCents"]:
        raise fail.conflict(
            f"{pkg['name']} now costs {format_money(pkg['priceCents'])}, not {format_money(seen_cents)}. Nothing was bought.",
            {"reason": "amount_changed", "amountCents": pkg["priceCents"]},
        )


def _changed(pkg: Package) -> AppError:
    return fail.conflict(f"{pkg['name']} has changed since you opened it. Nothing was bought.", {"reason": "amount_changed", "amountCents": pkg["priceCents"]})


def _refuse_new_terms(pkg: Package, kept: RecordedPurchase) -> None:
    now = (pkg["credits"], pkg["validDays"], pkg["durationMinutes"], sorted(pkg["kinds"]))
    if now != (kept["creditsTotal"], kept["validDays"], kept["durationMinutes"], sorted(kept["kinds"])):
        raise _changed(pkg)


async def _recorded_sale(t: Db, user_id: str, request_id: str, package_id: str, pay_method: str) -> _Sale | None:
    await repo.lock_request(t, user_id, request_id)
    kept = await repo.find_purchase_by_request(t, user_id, request_id)
    if kept is None:
        return None
    if kept["packageId"] != package_id or (kept["payMethod"] or "card") != pay_method:
        raise fail.conflict("You already started this with another pack or another way to pay. Check Money before you try again.", {"reason": "key_reused"})
    sale = _Sale(kept["id"], kept["providerId"], kept["name"], kept["creditsTotal"], kept["priceCents"], repeated=True)
    if kept["status"] != "canceled" and (pay_method != "card" or kept["status"] != "pending"):
        return sale
    page = await repo.pending_checkout_payment(t, kept["id"])
    if kept["status"] == "canceled" or page is None:
        raise fail.conflict("This can no longer be paid.", {"reason": "nothing_payable"})
    pkg = await _offered_package(t, package_id)
    _refuse_new_price(pkg, page["amountCents"])
    _refuse_new_terms(pkg, kept)
    sale.payment_id = page["id"]
    return sale


async def _new_sale(
    t: Db, user_id: str, display_name: str, package_id: str, pay_method: str, request_id: str | None, seen: tuple[int | None, str | None]
) -> _Sale:
    pkg = await _offered_package(t, package_id)
    if report_v3_enabled():
        await require_pair_bookable(t, user_id, await provider_user_id(t, pkg["providerId"]), await provider_display_name(t, pkg["providerId"]))
    if pay_method != "card":
        how = await get_pay_how(t, pkg["providerId"])
        if not any(c["value"] == pay_method and c["allowed"] for c in how["methodChoices"]):
            raise fail.bad_request("That way to pay isn’t offered here.", {"reason": "method_not_accepted"})
    seen_cents, seen_version = seen
    if seen_cents is not None:
        _refuse_new_price(pkg, seen_cents)
    if seen_version is not None and seen_version != terms_version(pkg):
        raise _changed(pkg)
    purchase_id = await create_purchase(t, pkg, user_id, request_id)
    await repo.set_pay_method(t, purchase_id, pay_method)
    sale = _Sale(purchase_id, pkg["providerId"], pkg["name"], pkg["credits"], pkg["priceCents"])
    if pay_method != "card":
        await _sold_outside(t, pkg, display_name, purchase_id, pay_method)
        return sale
    sale.close_sessions = await _close_older_card_purchases(t, user_id, package_id, purchase_id)
    sale.payment_id = await create_checkout_payment(
        t,
        {
            "providerId": pkg["providerId"],
            "payerUserId": user_id,
            "purpose": "package",
            "amountCents": pkg["priceCents"],
            "packagePurchaseId": purchase_id,
        },
    )
    return sale


def _told(sale: _Sale, coach_first: str, pay_method: str) -> str:
    if sale.repeated and pay_method == "card":
        return f"Already paid. {sale.name} is ready to use."
    if sale.repeated:
        return f"Already recorded — {coach_first} has your {sale.name} request."
    if pay_method == "cash":
        return f"Pay {coach_first} at your next session."
    return f"Thanks. {coach_first} is told you sent {format_money(sale.price_cents)}."


async def buy_package(
    db: Db,
    user_id: str,
    display_name: str,
    package_id: str,
    method: PayMethod | None,
    request_id: str | None,
    *,
    seen_cents: int | None = None,
    seen_version: str | None = None,
) -> PurchaseAnswer:
    pay_method = method if method is not None else "card"
    async with tx() as t:
        sale = await _recorded_sale(t, user_id, request_id, package_id, pay_method) if request_id is not None else None
        if sale is None:
            sale = await _new_sale(t, user_id, display_name, package_id, pay_method, request_id, (seen_cents, seen_version))
    if sale.payment_id is None:
        first = _first_name(await repo.coach_name(db, sale.provider_id), "Your coach")
        return {"purchase": {"id": sale.purchase_id}, "checkoutUrl": None, "message": _told(sale, first, pay_method)}
    original = await checkout_quote_svc.build_checkout_quote_inputs(db, sale.payment_id)
    if sale.close_sessions:
        await expire_checkouts(sale.close_sessions)
    slug = await repo.provider_slug(db, sale.provider_id)
    back = f"/p/{slug}?pack={sale.purchase_id}" if slug else "/today?package=1"
    url = await open_checkout(
        db,
        sale.payment_id,
        description=f"{sale.name} ({sale.credits} credits)",
        success_url=return_url(back, "paid"),
        cancel_url=return_url(f"{back}&payment=cancelled" if slug else back, "cancelled"),
        expires_at=clock.now() + timedelta(hours=1),
        quote=build_money_quote(original) if original else None,
    )
    return {"purchase": {"id": sale.purchase_id}, "checkoutUrl": url}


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
        owner = await maybe_one(t, repo.OWNER_NAME, [row["ownerUserId"]])
        family = _first_name((owner or {}).get("name") or "", "")
        count = row["creditsTotal"]
        await threads.direct_thread(t, row["providerId"], row["ownerUserId"])
        await updates.post_update(
            t,
            {
                "kind": "payment_received",
                "eventKey": f"payment_received:{purchase_id}:confirmed",
                "actor": "coach",
                "target": {"direct": {"providerId": row["providerId"], "familyUserId": row["ownerUserId"]}},
                "params": {
                    "family": family,
                    "item": f"{row['name']} ({count} lesson{'s' if count != 1 else ''})",
                    "amount": format_money(row["priceCents"]),
                    "coach": first,
                },
                "subject": {"type": "purchase", "id": purchase_id},
            },
        )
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
