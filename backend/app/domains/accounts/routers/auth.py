from collections.abc import Mapping
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Request, Response, status

from app.api.caller import CallerDep
from app.api.deps import AccountDuringReset, Database, PageSession
from app.api.route import ApiRoute
from app.api.web_session import drop_web_session, is_browser, keep_web_session
from app.core.errors import fail
from app.domains.accounts.routers import service_call
from app.domains.accounts.schemas import (
    CompletePasswordReset,
    CompleteSignUp,
    RefreshSession,
    SendCode,
    SendSignInCode,
    SignIn,
    SignOut,
    SignOutProofWanted,
    SignOutWithProof,
    StartSignIn,
    VerifyCode,
    VerifySignInCode,
)
from app.domains.accounts.service import codes
from app.domains.accounts.service import sign_in as sign_in_service
from app.domains.accounts.service.chat_boundary import chat_boundary_matches
from app.domains.accounts.service.me import session_account
from app.domains.accounts.service.sign_out_proofs import mint_sign_out_proof, redeem_sign_out_proof
from app.domains.accounts.types import (
    ApiSession,
    CodeSent,
    Device,
    MintProofData,
    ProofOfSignOut,
    RefreshStep,
    SessionAccount,
    SignInStep,
    SignUpToken,
    Started,
)
from app.domains.devices.service.devices import registration_of
from app.shared.wording import ERROR_REASONS

router = APIRouter(prefix="/auth", tags=["auth"], route_class=ApiRoute)


def _device_of(who: CallerDep) -> Device:
    device: Device = {"userAgent": who.user_agent}
    if who.client is not None:
        device["client"] = who.client
    return device


def _kept(request: Request, response: Response, raw: Mapping[str, Any] | None) -> ApiSession | None:
    if raw is None:
        return None
    if is_browser(request):
        keep_web_session(response, dict(raw))
        return None
    return {"token": raw["token"], "refreshToken": raw["refreshToken"], "expiresAt": datetime.fromisoformat(raw["expiresAt"])}


@router.post("/start", summary="Start signing in with a mobile number. Accounts with a password go to the password next, the rest get a texted code.")
async def start_sign_in(db: Database, who: CallerDep, form: StartSignIn) -> Started:
    return await service_call(sign_in_service.start_sign_in(db, form.phone, who.ip))


@router.post("/sign-in-codes", summary="Text a fresh sign-in code, or a reset code when the password is forgotten.")
async def send_sign_in_code(db: Database, who: CallerDep, form: SendSignInCode) -> CodeSent:
    return await service_call(codes.send_code(db, form.phone, form.purpose, who.ip))


@router.post("/sign-in-codes/verify", status_code=status.HTTP_201_CREATED, summary="Enter the texted code to sign in.")
async def verify_sign_in_code(request: Request, response: Response, db: Database, who: CallerDep, form: VerifySignInCode) -> SignInStep:
    done = await service_call(codes.verify_code(db, form.phone, form.code, _device_of(who)))
    return {"session": _kept(request, response, done["session"]), "next": done["next"]}


@router.post("/codes", summary="Text a code for one purpose: signing up, a one-time sign-in, or resetting the password.")
async def send_code(db: Database, who: CallerDep, form: SendCode) -> CodeSent:
    return await service_call(codes.send_intent_code(db, form.phone, form.intent, who.ip))


@router.post("/codes/verify", status_code=status.HTTP_201_CREATED, summary="Enter the code for the purpose it was sent for.")
async def verify_code(request: Request, response: Response, db: Database, who: CallerDep, form: VerifyCode) -> SignInStep | SignUpToken:
    done = await service_call(codes.verify_intent_code(db, form.phone, form.code, form.intent, _device_of(who)))
    if "completionToken" in done:
        return {"completionToken": done["completionToken"], "expiresAt": done["expiresAt"]}
    return {"session": _kept(request, response, done["session"]), "next": done["next"]}


@router.post("/sign-up", status_code=status.HTTP_201_CREATED, summary="Finish signing up with the token from the code, a name and a password.")
async def complete_sign_up(request: Request, response: Response, db: Database, who: CallerDep, form: CompleteSignUp) -> SignInStep:
    done = await service_call(sign_in_service.complete_sign_up(db, form.completion_token, form.display_name, form.password, who.ip, _device_of(who)))
    return {"session": _kept(request, response, done["session"]), "next": done["next"]}


@router.post("/password-reset", status_code=status.HTTP_201_CREATED, summary="Signed out with a reset code: set a new password and stay signed in.")
async def complete_password_reset(
    request: Request, response: Response, db: Database, actor: AccountDuringReset, who: CallerDep, form: CompletePasswordReset
) -> SignInStep:
    done = await service_call(sign_in_service.complete_reset(db, actor, who.token, form.password, _device_of(who)))
    return {"session": _kept(request, response, done["session"]), "next": done["next"]}


@router.post("/sign-in", status_code=status.HTTP_201_CREATED, summary="Sign in with a mobile number and password.")
async def sign_in(request: Request, response: Response, db: Database, who: CallerDep, form: SignIn) -> SignInStep:
    done = await service_call(sign_in_service.sign_in_with_password(db, form.phone, form.password, who.ip, _device_of(who)))
    return {"session": _kept(request, response, done["session"]), "next": done["next"]}


@router.post("/refresh", summary="Swap a refresh token for a new session. Works with an expired access token.")
async def refresh_session(request: Request, response: Response, db: Database, who: CallerDep, form: RefreshSession) -> RefreshStep:
    return {"session": _kept(request, response, (await service_call(sign_in_service.refresh_session(db, form.refresh_token)))["session"])}


@router.post("/sign-out", status_code=status.HTTP_204_NO_CONTENT, summary="Sign out of this device, and stop its push notifications when told how.")
async def sign_out(request: Request, response: Response, db: Database, who: CallerDep, form: SignOut | None = None, sent: PageSession = None) -> None:
    if sent is not None and who.auth_session_key and not chat_boundary_matches(who.auth_session_key, sent):
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_changed"})
    await service_call(sign_in_service.sign_out_session(db, (form.token if form else None) or who.token, form.device_token if form else None))
    if is_browser(request) and sent is None:
        drop_web_session(response)


@router.post("/sign-out/proof", summary="Get a one-purpose proof that signs out exactly this app session later.")
async def get_sign_out_proof(db: Database, actor: AccountDuringReset, who: CallerDep, form: SignOutProofWanted) -> ProofOfSignOut:
    registration = await registration_of(db, actor["userId"], form.device_token, who.auth_session_key) if form.device_token else None
    proof_data: MintProofData = {"sessionId": who.auth_session_key, "userId": actor["userId"], "authKind": who.auth_kind, "registration": registration}
    return {"signOutProof": await service_call(mint_sign_out_proof(db, proof_data))}


@router.post("/sign-out/with-proof", status_code=status.HTTP_204_NO_CONTENT, summary="Sign out with a proof when the session itself is gone.")
async def sign_out_with_proof(db: Database, form: SignOutWithProof) -> None:
    await service_call(redeem_sign_out_proof(db, form.proof))


@router.get("/session", summary="Get the signed-in account (user, own player profile, provider profile).")
async def get_signed_in(db: Database, who: CallerDep) -> SessionAccount | None:
    if who.actor is None:
        return None
    return await service_call(session_account(db, who.actor))
