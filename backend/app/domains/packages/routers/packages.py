from typing import Annotated

from fastapi import APIRouter, Path, status
from pydantic import ValidationError

from app.api.deps import CoachId, CurrentUser, Database, Visitor, tracks
from app.api.errors import wrong_input
from app.api.once import ONCE, Once
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.domains.packages.schemas import BuyAsk, NewPackage, PackageChanges
from app.domains.packages.service import packages, sell
from app.domains.packages.types import Package, PackageQuote, PendingPurchase, PublicPackage, PurchaseAnswer, PurchaseDone

router = APIRouter(route_class=ApiRoute, tags=["packages"])
PackageId = Annotated[str, Path(alias="packageId", description="The pack's id.")]
PurchaseId = Annotated[str, Path(alias="purchaseId", description="The purchase's id.")]
Slug = Annotated[str, Path(alias="slug", min_length=1, max_length=40, description="The coach's public name from their page link.")]


@router.get("/coach/packages", summary="The packs you sell.")
async def list_packages(db: Database, coach: CoachId) -> Complete[Package]:
    return {"items": await packages.list_packages(db, coach)}


@router.post("/coach/packages", dependencies=[ONCE], status_code=status.HTTP_201_CREATED, summary="Sell a new pack.")
async def add_package(db: Database, coach: CoachId, wish: NewPackage) -> Package:
    return await packages.add_package(db, coach, wish)


@router.patch("/coach/packages/{packageId}", summary="Change a pack. What you leave out stays as it is.")
async def change_package(db: Database, coach: CoachId, package_id: PackageId, changes: PackageChanges) -> Package:
    try:
        return await packages.change_package(db, coach, package_id, changes)
    except ValidationError as error:
        raise wrong_input(error) from None


@router.delete("/coach/packages/{packageId}", status_code=status.HTTP_204_NO_CONTENT, summary="Take a pack off sale. Buyers keep their credits.")
async def remove_package(db: Database, coach: CoachId, package_id: PackageId) -> None:
    await packages.delete_package(db, coach, package_id)


@router.get("/coaches/{slug}/packages", summary="The packs a coach sells.")
async def list_coach_packages(db: Database, who: Visitor, slug: Slug) -> Complete[PublicPackage]:
    return {"items": await packages.public_packages(db, who, slug)}


@router.get("/packages/{packageId}/quote", summary="A pack with its pay options and the coach’s pay details.")
async def quote_package(db: Database, me: CurrentUser, package_id: PackageId) -> PackageQuote:
    return await sell.quote_package(db, me["userId"], package_id)


@router.post(
    "/packages/{packageId}/purchases",
    status_code=status.HTTP_201_CREATED,
    dependencies=[tracks("checkout.opened")],
    summary="Buy a pack. Card returns hosted checkout, anything else waits for the coach to confirm.",
)
async def buy_package(db: Database, me: CurrentUser, package_id: PackageId, wish: BuyAsk, key: Once) -> PurchaseAnswer:
    return await sell.buy_package(db, me["userId"], me["displayName"], package_id, wish.method, key, seen_cents=wish.seen_cents, seen_version=wish.version)


@router.get("/package-purchases", summary="Your pack purchases waiting for the coach to confirm.")
async def list_package_purchases(db: Database, me: CurrentUser) -> Complete[PendingPurchase]:
    return {"items": await packages.pending_purchases(db, me["userId"])}


@router.post("/coach/package-purchases/{purchaseId}/mark-paid", dependencies=[ONCE], summary="Confirm a pack paid outside the app and unlock its credits.")
async def mark_purchase_paid(coach: CoachId, purchase_id: PurchaseId) -> PurchaseDone:
    return {"purchase": await sell.confirm_purchase_paid(coach, purchase_id)}


@router.post("/coach/package-purchases/{purchaseId}/mark-not-received", dependencies=[ONCE], summary="Cancel a pack that never arrived and tell the player.")
async def mark_purchase_not_received(coach: CoachId, purchase_id: PurchaseId) -> PurchaseDone:
    return {"purchase": await sell.cancel_purchase_unreceived(coach, purchase_id)}
