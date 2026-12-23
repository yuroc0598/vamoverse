from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.domains.packages.inputs import PackageInput, PackagesBuyInput, PackagesDeleteInput, PackagesMarkInput, PackagesPublicInput, PackagesQuoteInput
from app.domains.packages.schemas import NewPackage, PackageChanges
from app.domains.packages.service import packages
from app.domains.packages.service.sell import buy_package, cancel_purchase_unreceived, confirm_purchase_paid, quote_package


@command("packages.list", access="provider", mutates=False, summary="List your packages (prepaid credit bundles).")
async def packages_list(ctx: Context, _data: NoInput) -> Any:
    return await packages.list_packages(ctx.db, ctx.provider_id)


@command("packages.save", access="provider", mutates=True, summary="Create or edit a package, e.g. “10 privates for $800, valid 6 months”.")
async def packages_save(ctx: Context, data: PackageInput) -> Any:
    if data.id is not None:
        dumped = data.model_dump(exclude={"id"})
        full = PackageChanges.model_construct(_fields_set=set(dumped), **dumped)
        return await packages.change_package(ctx.db, ctx.provider_id, data.id, full)
    return await packages.add_package(ctx.db, ctx.provider_id, adopt(NewPackage, data))


@command("packages.public", access="public", mutates=False, summary="Packages a coach offers, by profile link.")
async def packages_public(ctx: Context, data: PackagesPublicInput) -> Any:
    return await packages.public_packages(ctx.db, ctx.actor, data.slug)


@command(
    "packages.delete",
    access="provider",
    mutates=True,
    summary="Delete a pack: it goes off sale and disappears from the pack lists; buyers keep their credits.",
)
async def packages_delete(ctx: Context, data: PackagesDeleteInput) -> Any:
    await packages.delete_package(ctx.db, ctx.provider_id, data.package_id)
    return {"deleted": True}


@command(
    "packages.quote",
    access="user",
    mutates=False,
    summary="A pack with its pay options, the suggested method and the coach’s pay details, for the shared Pay sheet.",
    assistant=False,
)
async def packages_quote(ctx: Context, data: PackagesQuoteInput) -> Any:
    return await quote_package(ctx.db, ctx.user_id, data.package_id)


@command(
    "packages.mine",
    access="user",
    mutates=False,
    summary="Your own pack purchases still waiting for the coach to confirm (Home pending-pack row). Pending only.",
)
async def packages_mine(ctx: Context, _data: NoInput) -> Any:
    return await packages.pending_purchases(ctx.db, ctx.user_id)


@command(
    "packages.buy",
    access="user",
    mutates=True,
    summary="Buy a package with a pay method: card returns hosted checkout, anything else records the order with that method and waits for the coach to confirm (credits stay locked until then).",
    assistant=False,
)
async def packages_buy(ctx: Context, data: PackagesBuyInput) -> Any:
    return await buy_package(ctx.db, ctx.user_id, ctx.me["displayName"], data.package_id, data.method, data.request_id)


@command("packages.markPaid", access="provider", mutates=True, summary="Got it: confirm a pack paid outside the app and unlock its credits.")
async def packages_mark_paid(ctx: Context, data: PackagesMarkInput) -> Any:
    return {"purchase": await confirm_purchase_paid(ctx.provider_id, data.purchase_id)}


@command("packages.markNotReceived", access="provider", mutates=True, summary="Not received: cancel a pack paid outside the app and tell the player.")
async def packages_mark_not_received(ctx: Context, data: PackagesMarkInput) -> Any:
    return {"purchase": await cancel_purchase_unreceived(ctx.provider_id, data.purchase_id)}


@command("credits.mine", access="user", mutates=False, summary="Your package credits with each coach.")
async def credits_mine(ctx: Context, _data: NoInput) -> Any:
    return await packages.list_purchases(ctx.db, owner_user_id=ctx.user_id)


@command("credits.sold", access="provider", mutates=False, summary="Packages the people you coach bought, and credits remaining.")
async def credits_sold(ctx: Context, _data: NoInput) -> Any:
    return await packages.list_purchases(ctx.db, provider_id=ctx.provider_id)
