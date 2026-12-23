from __future__ import annotations

from app.commands.registry import Context, command
from app.domains.events.inputs import (
    DayRef,
    EventId,
    MarkAttendanceInput,
    MoveRegistrationInput,
    OptionRef,
    RegistrationRef,
    RemoveRegistrationInput,
    WithdrawInput,
)
from app.domains.events.service import host as host_svc
from app.domains.events.types import (
    AdmittedSignup,
    AttendanceDay,
    AttendanceRow,
    MovedSignup,
    RegistrationMoveTargets,
    RegistrationRowView,
    RegistrationSheet,
    RemovedSignup,
    RosterSpots,
)


@command(
    "events.registrations",
    access="user",
    mutates=False,
    summary="Who signed up (hosts): player, age, rating or level, option, status, payment, no-photos, waiver, attendance. No phone numbers or emails.",
)
async def registrations(ctx: Context, data: OptionRef) -> list[RegistrationRowView]:
    return await host_svc.list_event_registrations(ctx.db, ctx.me, data.event_id, data.option_id)


@command(
    "events.rosterSummary", access="user", mutates=False, summary="Spots summary for the roster header (hosts): taken includes invites, waitlist is separate."
)
async def roster_summary(ctx: Context, data: OptionRef) -> RosterSpots:
    return await host_svc.summarize_roster(ctx.db, ctx.me, data.event_id, data.option_id)


@command("events.registrationsCsv", access="user", mutates=False, assistant=False, summary="The sign-up list as a CSV file (no contact details).")
async def registrations_csv(ctx: Context, data: EventId) -> RegistrationSheet:
    return await host_svc.export_registrations_csv(ctx.db, ctx.me, data.event_id)


@command("events.attendance", access="user", mutates=False, summary="Attendance for one event day (hosts).")
async def attendance(ctx: Context, data: DayRef) -> AttendanceDay:
    return await host_svc.read_attendance(ctx.db, ctx.me, data.event_id, data.day_id)


@command("events.markAttendance", access="user", mutates=True, summary="Mark a player present or absent on an event day (or clear it).")
async def mark_attendance(ctx: Context, data: MarkAttendanceInput) -> AttendanceRow:
    return await host_svc.save_attendance(ctx.db, ctx.me, data.registration_id, data.day_id, data.status)


@command(
    "events.moveTargets",
    access="user",
    mutates=False,
    summary="Where a confirmed sign-up can switch (another week, day or division): spots left, why a switch isn’t allowed, the refund choices and the confirm text.",
)
async def move_targets(ctx: Context, data: RegistrationRef) -> RegistrationMoveTargets:
    return await host_svc.list_move_targets(ctx.db, ctx.me, data.registration_id)


@command(
    "events.moveRegistration",
    access="user",
    mutates=True,
    assistant=False,
    summary="Switch a confirmed sign-up to another option: cancels it with the chosen refund and signs the player up again at the full price, all or nothing. Repeating it returns the same result.",
)
async def move_registration(ctx: Context, data: MoveRegistrationInput) -> MovedSignup:
    return await host_svc.move_signup(ctx.db, ctx.me, data.registration_id, data.to_option_id, data.refund)


@command(
    "events.withdraw",
    access="user",
    mutates=True,
    assistant=False,
    summary="Withdraw a match entry without a refund (hosts). The family is told; refunds stay with the organizer.",
)
async def withdraw(ctx: Context, data: WithdrawInput) -> RegistrationRowView:
    return await host_svc.withdraw_signup(ctx.db, ctx.me, data.registration_id, data.reason)


@command(
    "events.removeRegistration",
    access="user",
    mutates=True,
    assistant=False,
    summary="Remove a sign-up (organizer only), refunding in full, by the refund rule, or not at all.",
)
async def remove_registration(ctx: Context, data: RemoveRegistrationInput) -> RemovedSignup:
    return await host_svc.remove_signup(ctx.db, ctx.me, data.registration_id, data.refund)


@command(
    "events.admit",
    access="user",
    mutates=True,
    summary="Admit a player from the waitlist into a full camp group or division (organizer only): adds one place and gives it to them, the same way as when a spot opens.",
)
async def admit(ctx: Context, data: RegistrationRef) -> AdmittedSignup:
    return await host_svc.admit_signup(ctx.db, ctx.me, data.registration_id)
