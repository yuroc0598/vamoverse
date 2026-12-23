from typing import Any

from app.commands.registry import Context, command
from app.domains.accounts.inputs import (
    AuthSendCode,
    AuthSendIntent,
    AuthStart,
    AuthVerifyCode,
    AuthVerifyIntent,
    CompleteReset,
    CompleteSignUp,
    Refresh,
    SignIn,
    SignOut,
    SignOutProofIn,
    SignOutWithProof,
)
from app.domains.accounts.service.codes import send_code, send_intent_code, verify_code, verify_intent_code
from app.domains.accounts.service.sign_in import complete_reset, complete_sign_up, refresh_session, sign_in_with_password, sign_out_session, start_sign_in
from app.domains.accounts.service.sign_out_proofs import mint_sign_out_proof, redeem_sign_out_proof
from app.domains.accounts.types import Device, MintProofData
from app.domains.devices.service.devices import registration_of


def _device(ctx: Context) -> Device:
    device: Device = {"userAgent": ctx.user_agent}
    if ctx.client is not None:
        device["client"] = ctx.client
    return device


@command(
    "auth.start",
    access="public",
    mutates=True,
    assistant=False,
    summary="Sign-in front door: enter a mobile number. If it has an account with a password, the next step is the password; otherwise a 6-digit code is texted (sign-up, or signing in to an account with no password yet).",
)
async def auth_start(ctx: Context, data: AuthStart) -> Any:
    return await start_sign_in(ctx.db, data.phone, ctx.ip)


@command(
    "auth.sendCode",
    access="public",
    mutates=True,
    assistant=False,
    summary="Text a 6-digit code to sign in without the password (“Text me a code instead”) or to reset a forgotten password. The code lasts 10 minutes; ask again after 30 seconds.",
)
async def auth_send_code(ctx: Context, data: AuthSendCode) -> Any:
    return await send_code(ctx.db, data.phone, data.purpose, ctx.ip)


@command(
    "auth.verifyCode",
    access="public",
    mutates=True,
    assistant=False,
    summary="Enter the texted code. Signs you in and returns the session and the next step: set a password (after sign-up or a reset), finish setup, or done.",
)
async def auth_verify_code(ctx: Context, data: AuthVerifyCode) -> Any:
    done = await verify_code(ctx.db, data.phone, data.code, _device(ctx))
    return {"session": done["session"], "next": done["next"]}


@command(
    "auth.sendIntentCode",
    access="public",
    mutates=True,
    assistant=False,
    summary="Text a 6-digit code for one purpose: signUp (create an account), signIn (a one-time sign-in to an existing account) or resetPassword (set a new password). The answer is the same for every number, so it never says whether an account exists; a text is sent only when the purpose fits. The code lasts 10 minutes; ask again after 30 seconds.",
)
async def auth_send_intent_code(ctx: Context, data: AuthSendIntent) -> Any:
    return await send_intent_code(ctx.db, data.phone, data.intent, ctx.ip)


@command(
    "auth.verifyIntentCode",
    access="public",
    mutates=True,
    assistant=False,
    summary="Enter the code for the same purpose it was sent for. signIn returns the session and next step; resetPassword returns the restricted reset session (next setPassword); signUp returns a short-lived completionToken only, with no account or session until auth.completeSignUp. A code sent for another purpose answers no_code.",
)
async def auth_verify_intent_code(ctx: Context, data: AuthVerifyIntent) -> Any:
    done = await verify_intent_code(ctx.db, data.phone, data.code, data.intent, _device(ctx))
    if "completionToken" in done:
        return {"completionToken": done["completionToken"], "expiresAt": done["expiresAt"]}
    return {"session": done["session"], "next": done["next"]}


@command(
    "auth.completeSignUp",
    access="public",
    mutates=True,
    assistant=False,
    summary="Finish sign-up after the phone code: send the completionToken with your name and a password (at least 8 characters). This creates the account and signs you in; next is setup.",
)
async def auth_complete_sign_up(ctx: Context, data: CompleteSignUp) -> Any:
    done = await complete_sign_up(ctx.db, data.completion_token, data.display_name, data.password, ctx.ip, _device(ctx))
    return {"session": done["session"], "next": done["next"]}


@command(
    "auth.completeReset",
    access="user",
    mutates=True,
    assistant=False,
    verified_phone="exempt",
    level_gate="exempt",
    summary="Finish a password reset: send the new password from the reset session. It sets the password, ends the reset session and every other session, and returns a fresh ordinary session and the next step, so you end signed in.",
)
async def auth_complete_reset(ctx: Context, data: CompleteReset) -> Any:
    done = await complete_reset(ctx.db, ctx.me, ctx.token, data.password, _device(ctx))
    return {"session": done["session"], "next": done["next"]}


@command(
    "auth.signIn",
    access="public",
    mutates=True,
    assistant=False,
    summary="Sign in with your mobile number and password. Returns the session and the next step.",
)
async def auth_sign_in(ctx: Context, data: SignIn) -> Any:
    done = await sign_in_with_password(ctx.db, data.phone, data.password, ctx.ip, _device(ctx))
    return {"session": done["session"], "next": done["next"]}


@command("auth.refresh", access="public", mutates=True, assistant=False, summary="Swap a refresh token for a new session.")
async def auth_refresh(ctx: Context, data: Refresh) -> Any:
    return await refresh_session(ctx.db, data.refresh_token)


@command(
    "auth.signOut",
    access="public",
    mutates=True,
    assistant=False,
    summary="Sign out of this device. Send the refresh token (or the access token) and, to stop push notifications on this device, its APNs token: the session and only that device token of the same account are removed together, and only when this session (or an older build, before sessions were recorded) registered it.",
)
async def auth_sign_out(ctx: Context, data: SignOut) -> Any:
    await sign_out_session(ctx.db, data.token or ctx.token or None, data.device_token)
    return {"ok": True}


@command(
    "auth.signOutProof",
    access="user",
    mutates=True,
    assistant=False,
    verified_phone="exempt",
    level_gate="exempt",
    summary="Get a one-purpose sign-out proof for this app session (null for a web session). It can only be sent to auth.signOutWithProof, which signs out exactly this session and unlinks only the registration this same session wrote for deviceToken, if any (a device another session registered is never bound); it is not a login, refresh or bearer credential. The session keeps its latest few proofs; an older one can still sign the session out but can never remove a newer registration.",
)
async def auth_sign_out_proof(ctx: Context, data: SignOutProofIn) -> Any:
    registration = await registration_of(ctx.db, ctx.user_id, data.device_token, ctx.auth_session_key) if data.device_token else None
    proof_data: MintProofData = {"sessionId": ctx.auth_session_key, "userId": ctx.user_id, "authKind": ctx.auth_kind, "registration": registration}
    return {"signOutProof": await mint_sign_out_proof(ctx.db, proof_data)}


@command(
    "auth.signOutWithProof",
    access="public",
    mutates=True,
    assistant=False,
    summary="Finish a sign-out that could not reach the server: send the sign-out proof (no other credential). It signs out the one session it was made for and unlinks only the device registration it was bound to, so a later registration of the same device is never removed. Repeating it is harmless. A proof that is unknown, wrong or expired is refused for good with reason invalid_sign_out_proof.",
)
async def auth_sign_out_with_proof(ctx: Context, data: SignOutWithProof) -> Any:
    await redeem_sign_out_proof(ctx.db, data.proof)
    return {"ok": True}
