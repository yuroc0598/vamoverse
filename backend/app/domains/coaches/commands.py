from datetime import timedelta
from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.core import clock
from app.core.db import tx
from app.domains.coaches.inputs import (
    CertificationDeleteInput,
    CertificationInput,
    CourtId,
    CourtInput,
    CourtsList,
    CourtsReorderInput,
    HoursInput,
    MypageUpdateInput,
    ProviderSetupInput,
    ProviderUpdateInput,
    ReviewSafetyInput,
    SafetySubmission,
    TimeOffInput,
    TimeOffRemoveInput,
)
from app.domains.coaches.schemas import CertificationChanges, CoachPageChanges, CoachSettingsChanges, NewCertification, NewTimeOff, SafetyCheck, SetHours
from app.domains.coaches.service import courts
from app.domains.coaches.service.certifications import add_certification, change_certification, list_certifications, remove_certification
from app.domains.coaches.service.hours import add_time_off, get_hours, list_time_off, remove_time_off, set_hours
from app.domains.coaches.service.mypage import my_page_state, update_my_page
from app.domains.coaches.service.profile import create_provider, require_provider, update_provider
from app.domains.coaches.service.safety import list_pending_safety, review_safety_check, submit_safety_check
from app.domains.coaches.service.setup import coach_setup, dismiss_coach_setup, setup_flow
from app.domains.coaches.service.todo import coach_todo
from app.domains.payments.service.payhow import get_pay_how
from app.domains.schedule.service.start_times import busy_between, default_start, usual_start
from app.shared.format import window_text
from app.shared.wording import INVITE_COPY


@command("courts.list", access="provider", mutates=False, summary="List your home courts in your manual order.")
async def list_courts(ctx: Context, data: CourtsList) -> Any:
    return await courts.list_courts(ctx.db, ctx.provider_id, active_only=data.active_only, order="manual")


@command(
    "courts.save",
    access="provider",
    mutates=True,
    summary="Add or edit one of your courts (name, address, notes, booking link, booking window note, map location).",
)
async def save_court(ctx: Context, data: CourtInput) -> Any:
    court = data.model_dump(by_alias=True)
    return await (courts.replace_court(ctx.db, ctx.provider_id, data.id, court) if data.id else courts.add_court(ctx.db, ctx.provider_id, court))


@command("courts.delete", access="provider", mutates=True, summary="Remove one of your courts.")
async def delete_court(ctx: Context, data: CourtId) -> Any:
    await courts.delete_court(ctx.db, ctx.provider_id, data.court_id)
    return {"deleted": True}


@command(
    "courts.reorder",
    access="provider",
    mutates=True,
    summary="Reorder your home courts: send every court id once, in the new order. The order is used for your home courts in Settings and wherever courts are picked.",
)
async def reorder_courts(ctx: Context, data: CourtsReorderInput) -> Any:
    return await courts.reorder_courts(ctx.db, ctx.provider_id, data.court_ids)


@command(
    "provider.setup",
    access="user",
    mutates=True,
    assistant=False,
    summary="Start (or change) offering coaching and/or paid hitting.",
)
async def setup_provider(ctx: Context, data: ProviderSetupInput) -> Any:
    return await require_provider(ctx.db, await create_provider(ctx.db, ctx.me, offers_coaching=data.offers_coaching, offers_hitting=data.offers_hitting))


@command(
    "coach.todo",
    access="provider",
    mutates=False,
    summary="What is waiting on you: payments to check, players waiting for a spot, who hasn’t paid, and money to send back. Null when there is nothing.",
)
async def get_coach_todo(ctx: Context, data: NoInput) -> Any:
    return await coach_todo(ctx.db, ctx.provider_id)


@command(
    "coach.setup",
    access="provider",
    mutates=False,
    summary="The new-coach checklist: how you get paid (card, Venmo, Zelle, cash), your first lesson time, and sharing your link. Null once you have a booking or closed it.",
)
async def get_coach_setup(ctx: Context, data: NoInput) -> Any:
    return await coach_setup(ctx.db, ctx.provider_id)


@command(
    "coach.setupSteps",
    access="provider",
    mutates=False,
    summary="The coach and hitter setup flow: five steps in order (offer: lesson length and price; hours: bookable weekly hours and courts; pay: at least one way to get paid; cancel: the cancel rule, 24 hours by default; page: photo, bio, certifications), each with done, required and the page to open. openTimes is true once offer, hours and pay are done (players can pick open times on your page); canTakeBookings is true once pay is done (invites, one-off lessons and camps can be booked). missing lists the required steps still open. share is your page link.",
)
async def get_setup_steps(ctx: Context, data: NoInput) -> Any:
    return await setup_flow(ctx.db, ctx.provider_id)


@command(
    "hours.get",
    access="provider",
    mutates=False,
    summary="Your bookable weekly hours (in your time zone, with the court for each block) and the time you keep between lessons (0, 15 or 30 minutes).",
)
async def get_hours_command(ctx: Context, data: NoInput) -> Any:
    return await get_hours(ctx.db, ctx.provider_id)


@command(
    "hours.set",
    access="provider",
    mutates=True,
    summary="Save your bookable weekly hours, replacing the whole week: blocks of weekday (0 = Sunday), start and end time (HH:MM, your time zone) and an optional court; blocks on one day can’t overlap. Optionally the time between lessons (0, 15 or 30). Open times on your page come from these hours minus anything on your calendar.",
)
async def set_hours_command(ctx: Context, data: HoursInput) -> Any:
    return await set_hours(ctx.db, ctx.provider_id, adopt(SetHours, data))


@command(
    "timeOff.list",
    access="provider",
    mutates=False,
    summary="Times you blocked off (once or weekly), with the note only you see.",
)
async def list_time_off_command(ctx: Context, data: NoInput) -> Any:
    return await list_time_off(ctx.db, ctx.provider_id)


@command(
    "timeOff.add",
    access="provider",
    mutates=True,
    summary="Block this time: a date with start and end (your time zone), once or weekly (optionally until a date), with an optional note only you see. Blocked time shows on your own calendar and is never offered as an open time.",
)
async def add_time_off_command(ctx: Context, data: TimeOffInput) -> Any:
    return await add_time_off(ctx.db, ctx.provider_id, adopt(NewTimeOff, data))


@command(
    "timeOff.remove",
    access="provider",
    mutates=True,
    summary="Remove a block (all of its weeks when it repeats).",
)
async def remove_time_off_command(ctx: Context, data: TimeOffRemoveInput) -> Any:
    await remove_time_off(ctx.provider_id, data.id)
    return {"removed": True}


@command(
    "coach.dismissSetup",
    access="provider",
    mutates=True,
    summary="Close the new-coach checklist for good.",
)
async def dismiss_setup(ctx: Context, data: NoInput) -> Any:
    await dismiss_coach_setup(ctx.db, ctx.provider_id)
    return {"ok": True}


@command(
    "provider.settings",
    access="provider",
    mutates=False,
    summary="Get your coaching and paid hitting business settings: rates, policies, payouts, plan, and how players pay you (payHow: Venmo, Zelle, and which methods you can offer).",
)
async def get_provider_settings(ctx: Context, data: NoInput) -> Any:
    settings = await require_provider(ctx.db, ctx.provider_id)
    now = clock.now()
    busy = await busy_between(ctx.db, ctx.provider_id, now, now + timedelta(days=2))
    return {
        **settings,
        "payHow": await get_pay_how(ctx.db, ctx.provider_id),
        "defaultStart": default_start(settings["timezone"], now, busy, await usual_start(ctx.db, ctx.provider_id)),
        "weeklyCardText": INVITE_COPY["formDayBefore"].replace("{window}", window_text(settings["cancelWindowHours"]), 1),
    }


@command(
    "provider.update",
    access="provider",
    mutates=True,
    summary="Update your business settings: rates, cancellation window, late-cancel and no-show fees, bio, profile link.",
)
async def update_provider_command(ctx: Context, data: ProviderUpdateInput) -> Any:
    return await update_provider(ctx.db, ctx.provider_id, adopt(CoachSettingsChanges, data))


@command(
    "certifications.list",
    access="provider",
    mutates=False,
    summary="Your certifications (USPTA, PTR, …), including expired ones.",
)
async def list_certifications_command(ctx: Context, data: NoInput) -> Any:
    return await list_certifications(ctx.db, ctx.provider_id)


@command(
    "certifications.save",
    access="provider",
    mutates=True,
    summary="Add or edit a certification on your public page: name, level, year earned, optional expiry date and proof link. Shown as self-reported.",
)
async def save_certification_command(ctx: Context, data: CertificationInput) -> Any:
    if data.id:
        whole = {"level": None, "expiresOn": None, "proofUrl": None, **adopt(CertificationChanges, data).given()}
        return await change_certification(ctx.provider_id, data.id, CertificationChanges.model_validate(whole))
    async with tx() as t:
        return await add_certification(t, ctx.provider_id, adopt(NewCertification, data))


@command(
    "certifications.delete",
    access="provider",
    mutates=True,
    summary="Remove one of your certifications.",
)
async def delete_certification_command(ctx: Context, data: CertificationDeleteInput) -> Any:
    await remove_certification(ctx.db, ctx.provider_id, data.id)
    return {"deleted": True}


@command(
    "safety.submit",
    access="provider",
    mutates=True,
    assistant=False,
    summary="Submit your USTA Safe Play ID or background-check reference to unlock sessions for juniors.",
)
async def submit_safety(ctx: Context, data: SafetySubmission) -> Any:
    await submit_safety_check(ctx.db, ctx.provider_id, adopt(SafetyCheck, data))
    return {"status": "pending"}


@command(
    "admin.safetyQueue",
    access="admin",
    mutates=False,
    summary="Safety checks waiting for review.",
)
async def safety_queue(ctx: Context, data: NoInput) -> Any:
    return await list_pending_safety(ctx.db)


@command(
    "admin.reviewSafety",
    access="admin",
    mutates=True,
    summary="Approve or reject a provider’s safety check.",
)
async def review_safety(ctx: Context, data: ReviewSafetyInput) -> Any:
    await review_safety_check(ctx.db, ctx.user_id, data.provider_id, data.approve)
    return {"reviewed": True}


@command(
    "mypage.get",
    access="provider",
    mutates=False,
    summary="Your My page state for Edit my page: whether the Credentials and Upcoming sections show, the ids of upcoming sessions hidden from the page (they stay on the calendar), and your upcoming public sessions, newest last, each marked hidden or not. Past sessions are never listed.",
)
async def get_mypage(ctx: Context, data: NoInput) -> Any:
    return await my_page_state(ctx.db, ctx.provider_id)


@command(
    "mypage.update",
    access="provider",
    mutates=True,
    summary="Edit your My page: show or hide the Credentials section (showCredentials), show or hide the Upcoming section (showUpcoming), or hide one upcoming session, camp, or lesson series from the page or show it again (hideSessionId, unhideSessionId, hideEventId, unhideEventId, hideOfferingId, unhideOfferingId; hidden rows stay bookable on the calendar). Stopping a series lives in Lessons management (offerings.archive), not here. Only the fields you send change.",
)
async def update_mypage(ctx: Context, data: MypageUpdateInput) -> Any:
    return await update_my_page(ctx.db, ctx.provider_id, adopt(CoachPageChanges, data))
