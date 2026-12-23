from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.domains.accounts.family_schemas import OnboardingData, PrivacyChanges
from app.domains.accounts.inputs import OnboardingComplete, PrivacySet
from app.domains.accounts.service.me import me_page
from app.domains.accounts.service.onboarding import complete_onboarding
from app.domains.accounts.service.privacy import read_privacy, set_privacy


@command(
    "me.get",
    access="user",
    mutates=False,
    summary="The Me page, ready to show: five groups in order (You, Family, Money, Coaching, Settings), each with its rows, wording and the page to open.",
)
async def me_get(ctx: Context, data: NoInput) -> Any:
    return await me_page(ctx.db, ctx.me)


@command("me.privacy.get", access="user", mutates=False, summary="Who can find you: per-channel switches (name, phone, email). Only you can see this.")
async def me_privacy_get(ctx: Context, data: NoInput) -> Any:
    return await read_privacy(ctx.db, ctx.user_id)


@command(
    "me.privacy.set", access="user", mutates=True, summary="Set who can find you per channel. Juniors cap at connections (a guardian never widens to everyone)."
)
async def me_privacy_set(ctx: Context, data: PrivacySet) -> Any:
    return await set_privacy(ctx.db, ctx.user_id, adopt(PrivacyChanges, data))


@command(
    "onboarding.complete",
    access="user",
    mutates=True,
    assistant=False,
    level_gate="exempt",
    summary="Finish sign-up on one page: your name, your @username (left out, one is made from your name), that you are 18 or older, and any of: you play (then a rating or level is required), you book for your kids (add each one, with a guardian tick per child), you coach, you offer paid hitting. Returns the kids just added and whether to go back to the link you came from or to set up your business.",
)
async def onboarding_complete(ctx: Context, data: OnboardingComplete) -> Any:
    return await complete_onboarding(ctx.db, ctx.me, OnboardingData.model_validate(data.model_dump(exclude_unset=True)), ctx.ip)
