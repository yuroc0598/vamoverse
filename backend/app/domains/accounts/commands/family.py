from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.domains.accounts.family_schemas import PlayerChanges
from app.domains.accounts.inputs import AddJuniorInput, RemoveJunior, TierOptions
from app.domains.accounts.inputs import PlayerUpdateInput as PlayersUpdate
from app.domains.accounts.service.guardians import add_junior, remove_junior
from app.domains.accounts.service.players import list_family, tier_options, update_player


@command("family.list", access="user", mutates=False, summary="List your player profile and the juniors you manage.")
async def family_list(ctx: Context, data: NoInput) -> Any:
    return await list_family(ctx.db, ctx.me)


@command(
    "profile.tierOptions",
    access="public",
    mutates=False,
    summary="The levels (tiers) a player without a rating can pick. Red, orange and green ball are for juniors only.",
)
async def profile_tier_options(ctx: Context, data: TierOptions) -> Any:
    return {"tiers": await tier_options(ctx.db, ctx.actor, data.player_id, data.junior or False)}


@command("players.update", access="user", mutates=True, summary="Updat" + "e a player profile you manage (name, gender, ratings, UTR profile id).")
async def players_update(ctx: Context, data: PlayersUpdate) -> Any:
    assert ctx.actor is not None
    return await update_player(ctx.db, ctx.actor, data.player_id, adopt(PlayerChanges, data))


@command("family.addJunior", access="user", mutates=True, assistant=False, summary="Add a junior you are the parent or guardian of, with signed consent.")
async def family_add_junior(ctx: Context, data: AddJuniorInput) -> Any:
    return await add_junior(ctx.db, ctx.me, data, ctx.ip)


@command(
    "family.removeJunior",
    access="user",
    mutates=True,
    assistant=False,
    summary="Remove a kid you manage. Refused while they have lessons or camps coming up that you booked or signed up for (reason kid_has_upcoming, with the count; a coach’s invite you haven’t answered doesn’t count and is declined quietly), or while a lesson that just ended is still settling its payment (reason kid_payments_settling). family.list gives each row upcomingCount and settling, so the app can say so before asking. They leave your family and can’t be booked again; their photo is deleted; their coaches keep their past lessons, notes and progress.",
)
async def family_remove_junior(ctx: Context, data: RemoveJunior) -> Any:
    await remove_junior(ctx.db, ctx.me, data.player_id)
    return {"removed": True}
