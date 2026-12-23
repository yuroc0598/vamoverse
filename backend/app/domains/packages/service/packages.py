import re
from typing import Any

from app.core.db import Db
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.accounts.types import Actor
from app.domains.coaches.service.profile import require_public_provider
from app.domains.packages.repo import packages as repo
from app.domains.packages.schemas import NewPackage, PackageChanges
from app.domains.packages.types import CreditTarget, Package, PackagePurchase, PendingPurchase, PublicPackage, PurchaseDetail
from app.domains.students.service.blocks import pair_block_state, provider_user_id
from app.shared.fees import processing_fee_cents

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
    provider = await require_public_provider(db, slug)
    blocked = await pair_block_state(db, actor["userId"], await provider_user_id(db, provider["id"])) if actor is not None else "none"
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
        purchase_id, pkg["id"], pkg["providerId"], owner_user_id, list(pkg["kinds"]), pkg["credits"], pkg["durationMinutes"], request_id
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
    return await repo.pending_purchases(db, owner_user_id)
