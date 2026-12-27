import re
from typing import Any

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.accounts.service.visibility import readable_lines
from app.domains.accounts.types import Actor
from app.domains.chat.service import threads, updates
from app.domains.coaches.service.profile import require_public_provider
from app.domains.packages.repo import packages as repo
from app.domains.packages.schemas import NewPackage, PackageChanges
from app.domains.packages.types import CreditTarget, Package, PackagePurchase, PendingPurchase, PublicPackage, PurchaseDetail
from app.domains.payments.service.stopped import payment_stopped_for
from app.domains.students.service.blocks import pair_block_state, provider_user_id
from app.shared.fees import processing_fee_cents
from app.shared.format_money import format_money
from app.shared.names import first_name

CLIENT_PACKAGE_ID = re.compile(r"^pkg_[0-9a-f]{32}$", re.ASCII)

SOLD_BY_LENGTH = ("private", "hitting")


def pack_usable(pack: Package) -> bool:
    return pack["active"] and len(pack["kinds"]) > 0 and (not any(kind in SOLD_BY_LENGTH for kind in pack["kinds"]) or pack["durationMinutes"] is not None)


def _with_fee(row: Package) -> Package:
    fee = processing_fee_cents(row["priceCents"])
    return {**row, "processingFeeCents": fee, "totalCents": row["priceCents"] + fee}


async def list_packages(db: Db, provider_id: str, *, active_only: bool | None = None) -> list[Package]:
    return [_with_fee(row) for row in await repo.list_packages(db, provider_id, active_only=bool(active_only))]


async def get_package(db: Db, package_id: str) -> Package | None:
    row = await repo.get_package(db, package_id)
    if row is None:
        return None
    return _with_fee(row)


async def lock_package_for_sale(t: Db, package_id: str) -> Package | None:
    row = await repo.lock_package_for_sale(t, package_id)
    if row is None:
        return None
    return _with_fee(row)


async def add_package(db: Db, provider_id: str, data: NewPackage) -> Package:
    values = [data.name, data.credits, data.price_cents, data.valid_days, data.kinds, data.active, data.duration_minutes]
    row = await repo.save_package(db, provider_id, None, values, update=False)
    if row is None:
        raise fail.not_found("Package")
    return _with_fee(row)


async def change_package(db: Db, provider_id: str, package_id: str, changes: PackageChanges) -> Package:
    update = bool(package_id and not CLIENT_PACKAGE_ID.search(package_id))
    stored = await get_package(db, package_id)
    if stored is None:
        if update:
            raise fail.not_found("Package")
        base: dict[str, Any] = {}
    elif stored["providerId"] != provider_id:
        raise fail.not_found("Package")
    else:
        base = {
            "name": stored["name"],
            "credits": stored["credits"],
            "price_cents": stored["priceCents"],
            "valid_days": stored["validDays"],
            "duration_minutes": stored["durationMinutes"],
            "kinds": stored["kinds"],
            "active": stored["active"],
        }
    merged = {**base, **changes.model_dump(exclude_unset=True)}
    shaped = NewPackage.model_validate(merged)
    values = [shaped.name, shaped.credits, shaped.price_cents, shaped.valid_days, shaped.kinds, shaped.active, shaped.duration_minutes]
    row = await repo.save_package(db, provider_id, package_id, values, update=update)
    if row is None:
        raise fail.not_found("Package")
    return _with_fee(row)


async def public_packages(db: Db, actor: Actor | None, slug: str) -> list[PublicPackage]:
    provider = await require_public_provider(db, slug, actor["userId"] if actor else "")
    blocked = await pair_block_state(db, actor["userId"], await provider_user_id(db, provider["id"])) if actor is not None else "none"
    if actor is None or actor["providerId"] != provider["id"]:
        owner = await provider_user_id(db, provider["id"])
        if not (await readable_lines(db, actor["userId"] if actor else "", owner)).get("prices", True):
            owned = {row["id"] for row in await db.query(repo.OWNED_PACKAGES_WITH_CREDIT, [actor["userId"], provider["id"]])} if actor is not None else set()
            return [{**pkg, "blocked": blocked} for pkg in await list_packages(db, provider["id"], active_only=True) if pkg["id"] in owned]
    return [{**pkg, "blocked": blocked} for pkg in await list_packages(db, provider["id"], active_only=True)]


async def delete_package(db: Db, provider_id: str, package_id: str) -> None:
    rows = await repo.delete_package(db, provider_id, package_id)
    if not rows:
        raise fail.not_found("Package")


async def create_purchase(db: Db, pkg: Package, owner_user_id: str, request_id: str | None = None) -> str:
    if not pack_usable(pkg):
        raise fail.conflict("This prepaid pack is no longer offered.")
    if request_id is not None:
        existing = await repo.find_purchase_by_request(db, owner_user_id, request_id)
        if existing is not None:
            return existing["id"]
    purchase_id = new_id("pkp")
    purchase = repo.NewPurchase(
        purchase_id=purchase_id,
        package_id=pkg["id"],
        provider_id=pkg["providerId"],
        owner_user_id=owner_user_id,
        kinds=list(pkg["kinds"]),
        credits_total=pkg["credits"],
        duration_minutes=pkg["durationMinutes"],
        request_id=request_id,
        name=pkg["name"],
        price_cents=pkg["priceCents"],
        valid_days=pkg["validDays"],
    )
    inserted = await repo.insert_purchase(db, purchase)
    if inserted:
        return inserted[0]["id"]
    if request_id is None:
        raise RuntimeError("purchase just created is missing")
    found = await repo.find_purchase_by_request(db, owner_user_id, request_id)
    if found is None:
        raise RuntimeError("purchase just created is missing")
    return found["id"]


async def activate_purchase(db: Db, purchase_id: str) -> None:
    await repo.activate_purchase(db, purchase_id)
    await post_pack_bought_update(db, purchase_id)


async def post_pack_bought_update(t: Db, purchase_id: str) -> None:
    row = await get_purchase(t, purchase_id)
    if row is None:
        return
    if row["payMethod"] != "card":
        return
    owner = await maybe_one(t, repo.OWNER_NAME, [row["ownerUserId"]])
    who = first_name((owner or {}).get("name") or "")
    await threads.direct_thread(t, row["providerId"], row["ownerUserId"])
    params = {"who": who, "whoId": row["ownerUserId"], "item": row["name"] or f"{row['creditsTotal']} private lessons"}
    await updates.post_update(
        t,
        {
            "kind": "pack_bought",
            "eventKey": f"pack_bought:{purchase_id}:paid",
            "actor": "family",
            "target": {"direct": {"providerId": row["providerId"], "familyUserId": row["ownerUserId"]}},
            "params": params,
            "subject": {"type": "purchase", "id": purchase_id},
        },
    )


async def post_pack_bought_cash(t: Db, purchase_id: str) -> None:
    row = await get_purchase(t, purchase_id)
    if row is None or row["payMethod"] != "cash":
        return
    owner = await maybe_one(t, repo.OWNER_NAME, [row["ownerUserId"]])
    who = first_name((owner or {}).get("name") or "")
    await threads.direct_thread(t, row["providerId"], row["ownerUserId"])
    await updates.post_update(
        t,
        {
            "kind": "pack_bought_cash",
            "eventKey": f"pack_bought_cash:{purchase_id}:bought",
            "actor": "family",
            "target": {"direct": {"providerId": row["providerId"], "familyUserId": row["ownerUserId"]}},
            "params": {
                "who": who,
                "whoId": row["ownerUserId"],
                "item": row["name"] or f"{row['creditsTotal']} private lessons",
                "amount": format_money(row["priceCents"]),
            },
            "subject": {"type": "purchase", "id": purchase_id},
        },
    )


async def cancel_purchase(db: Db, purchase_id: str) -> None:
    await repo.cancel_purchase(db, purchase_id)


async def get_purchase(db: Db, purchase_id: str) -> PurchaseDetail | None:
    return await repo.get_purchase(db, purchase_id)


async def lock_usable_credit(db: Db, owner_user_id: str, provider_id: str, target: CreditTarget) -> str | None:
    row = await repo.lock_usable_credit(db, owner_user_id, provider_id, target)
    return row["id"] if row is not None else None


async def spend_credit(db: Db, purchase_id: str) -> None:
    await repo.spend_credit(db, purchase_id)


async def return_credit(db: Db, purchase_id: str) -> None:
    await repo.return_credit(db, purchase_id)


async def credit_balance(db: Db, owner_user_id: str, provider_id: str, target: CreditTarget) -> int:
    row = await repo.credit_balance(db, owner_user_id, provider_id, target)
    return row["left"] if row is not None else 0


async def list_purchases(db: Db, *, owner_user_id: str | None = None, provider_id: str | None = None) -> list[PackagePurchase]:
    return await repo.list_purchases(db, owner_user_id, provider_id)


async def pending_purchases(db: Db, owner_user_id: str) -> list[PendingPurchase]:
    rows = await repo.pending_purchases(db, owner_user_id)
    return [{**row, "paymentStopped": await payment_stopped_for(db, "purchase", row["id"], row["status"])} for row in rows]
