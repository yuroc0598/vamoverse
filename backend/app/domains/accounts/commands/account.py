from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.domains.accounts.inputs import (
    AccountGet,
    AccountUpdate,
    ChangePasswordIn,
    ChangePhoneResend,
    ChangePhoneStart,
    ChangePhoneVerify,
    DeleteAccount,
    PasswordCodeVerifyIn,
    PasswordProofIn,
    SetLevel,
    SetPassword,
    SuggestUsername,
)
from app.domains.accounts.schemas import AccountChanges
from app.domains.accounts.service.accounts import delete_account, get_account, set_account_level, update_account
from app.domains.accounts.service.me import session_account
from app.domains.accounts.service.password_step_up import change_password, password_code_send, password_code_verify, password_proof
from app.domains.accounts.service.phone_change import change_phone_resend, change_phone_start, change_phone_verify
from app.domains.accounts.service.sign_in import set_password
from app.domains.accounts.service.usernames import suggest_username


@command("account.me", access="public", mutates=False, summary="Get the signed-in account (user, own player profile, provider profile).")
async def account_me(ctx: Context, data: NoInput) -> Any:
    if ctx.actor is None:
        return None
    return await session_account(ctx.db, ctx.actor)


@command(
    "account.get",
    access="user",
    mutates=False,
    verified_phone="exempt",
    chat_boundary="web-session-if-sent",
    summary="Get your account details and notification preferences, including your About me intro (aboutMe, null when empty).",
)
async def account_get(ctx: Context, data: AccountGet) -> Any:
    return await get_account(ctx.db, ctx.user_id)


@command(
    "account.update",
    access="user",
    mutates=True,
    chat_boundary="web-session-if-sent",
    summary="Updat"
    + "e your name, your @username (unique, any letter case), your optional email (never a way to sign in), notification preferences, your optional city, your optional About me intro (aboutMe: up to 500 characters, line breaks kept, empty or null clears it; shown on your own public profile; refused with about_me_too_long or about_me_invalid), whether new group chats you join start by showing your name and photo (off by default; groups you are already in and groups you join through your kids are never changed), or who can find you in Find → Players: everyone, connections (only people you’re connected to) or none (nobody; your connections, chats and bookings keep working). Everyone starts at everyone.",
)
async def account_update(ctx: Context, data: AccountUpdate) -> Any:
    return await update_account(ctx.db, ctx.me, ctx.auth_kind, ctx.auth_session_key, data.chat_boundary, adopt(AccountChanges, data))


@command(
    "account.suggestUsername",
    access="user",
    mutates=False,
    assistant=False,
    level_gate="exempt",
    summary="A free @username made from a name, to pre-fill sign-up or Me. Kids have no username.",
)
async def account_suggest_username(ctx: Context, data: SuggestUsername) -> Any:
    return {"username": await suggest_username(ctx.db, data.name, ctx.user_id)}


@command(
    "account.setPassword",
    access="user",
    mutates=True,
    assistant=False,
    verified_phone="exempt",
    level_gate="exempt",
    chat_boundary="web-session-if-sent",
    summary="Set or change your password (at least 8 characters). Changing a password you already have needs currentPassword, except right after a reset code. This device stays signed in; others are signed out. Returns the next step.",
)
async def account_set_password(ctx: Context, data: SetPassword) -> Any:
    return {"next": (await set_password(ctx.db, ctx.me, data.password, ctx.token, data.current_password))["next"]}


@command(
    "account.setLevel",
    access="user",
    mutates=True,
    assistant=False,
    level_gate="exempt",
    summary="Answer the level step: your rating(s) or a level (tier), or that you don’t play (only if you’ve never booked as a player).",
)
async def account_set_level(ctx: Context, data: SetLevel) -> Any:
    return await set_account_level(ctx.db, ctx.me, data.plays_tennis, data.level)


@command(
    "account.delete", access="user", mutates=True, assistant=False, verified_phone="exempt", summary="Permanently delete your account and your juniors’ data."
)
async def account_delete(ctx: Context, data: DeleteAccount) -> Any:
    await delete_account(ctx.db, ctx.me)
    return {"deleted": True}


@command(
    "account.passwordProof",
    access="user",
    mutates=True,
    assistant=False,
    pumps_delivery=False,
    summary="Step 1 of changing your password: prove it is you with your current password. Returns a proof (a secret that lasts 10 minutes, works once, and only on this device) to send with account.changePassword. If you have no password, or forgot it, use account.passwordCodeSend instead.",
)
async def account_password_proof(ctx: Context, data: PasswordProofIn) -> Any:
    return await password_proof(ctx.db, ctx.user_id, ctx.auth_session_key, ctx.ip, data.current_password)


@command(
    "account.passwordCodeSend",
    access="user",
    mutates=True,
    assistant=False,
    pumps_delivery=False,
    summary="Text a 6-digit code to your current verified mobile number, to prove it is you before changing your password. Works for accounts with or without a password. The answer says when you can ask again (resendAt, 30 seconds).",
)
async def account_password_code_send(ctx: Context, data: NoInput) -> Any:
    return await password_code_send(ctx.db, ctx.user_id, ctx.auth_session_key, ctx.ip)


@command(
    "account.passwordCodeVerify",
    access="user",
    mutates=True,
    assistant=False,
    pumps_delivery=False,
    summary="Enter the 6-digit code from account.passwordCodeSend. Returns a proof (a secret that lasts 10 minutes, works once, and only on this device) to send with account.changePassword.",
)
async def account_password_code_verify(ctx: Context, data: PasswordCodeVerifyIn) -> Any:
    return await password_code_verify(ctx.db, ctx.user_id, ctx.auth_session_key, data.code)


@command(
    "account.changePassword",
    access="user",
    mutates=True,
    assistant=False,
    pumps_delivery=False,
    summary="Set a new password (at least 8 characters) with a proof from account.passwordProof or account.passwordCodeVerify. No current password is sent. This device stays signed in; every other device is signed out. Returns how many other devices were signed out.",
)
async def account_change_password(ctx: Context, data: ChangePasswordIn) -> Any:
    return await change_password(ctx.db, ctx.user_id, ctx.auth_session_key, data.proof, data.password)


@command(
    "account.changePhoneStart",
    access="user",
    mutates=True,
    assistant=False,
    pumps_delivery=False,
    summary="Start changing your verified mobile number: send a code to the new number. Needs your current password (if you have one) or a sign-in on this device in the last 10 minutes. Same answer for every number; delivery is not confirmed.",
)
async def account_change_phone_start(ctx: Context, data: ChangePhoneStart) -> Any:
    return await change_phone_start(ctx.db, ctx.user_id, ctx.auth_session_key, ctx.ip, data.phone, data.current_password)


@command(
    "account.changePhoneResend",
    access="user",
    mutates=True,
    assistant=False,
    pumps_delivery=False,
    summary="Send a new code to the same new number for the change you started on this device. No password again; limited like Start.",
)
async def account_change_phone_resend(ctx: Context, data: ChangePhoneResend) -> Any:
    return await change_phone_resend(ctx.db, ctx.user_id, ctx.auth_session_key, ctx.ip, data.phone)


@command(
    "account.changePhoneVerify",
    access="user",
    mutates=True,
    assistant=False,
    summary="Finish changing your mobile number with the 6-digit code. This device stays signed in; your other devices are signed out; the previous number and email are notified.",
)
async def account_change_phone_verify(ctx: Context, data: ChangePhoneVerify) -> Any:
    return await change_phone_verify(ctx.db, ctx.user_id, ctx.auth_session_key, data.phone, data.code)
