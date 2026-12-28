from fastapi import APIRouter, Request, status

from app.api.caller import CallerDep, forget_caller
from app.api.deps import QUEUES_NOTHING, SAME_PAGE_IF_SENT, Account, AccountDuringReset, CurrentUser, Database, PageSession, VerifiedAccount, tracks
from app.api.route import ONLY_READS, ApiRoute
from app.core.activity.record import leaving_with
from app.domains.accounts.routers import service_call
from app.domains.accounts.schemas import (
    AccountChanges,
    ChangePasswordBody,
    DeleteAccountBody,
    MyLevel,
    PasswordCodeBody,
    PasswordProofBody,
    PhoneBody,
    SetPasswordBody,
    StartPhoneChangeBody,
    SuggestUsernameBody,
    VerifyPhoneChangeBody,
)
from app.domains.accounts.service import accounts as accounts_service
from app.domains.accounts.service import deletion_proof as deletion_proof_service
from app.domains.accounts.service import password_step_up, phone_change
from app.domains.accounts.service import sign_in as sign_in_service
from app.domains.accounts.service import usernames as usernames_service
from app.domains.accounts.types import (
    AccountDeleted,
    AccountDetails,
    Actor,
    CodeSent,
    DeleteBlockers,
    PasswordChanged,
    PasswordCodeSent,
    PasswordNext,
    PhoneSwapped,
    ProofIssued,
    UsernameSuggestion,
)

router = APIRouter(prefix="/me", tags=["me"], route_class=ApiRoute)


@router.get("/account", dependencies=[SAME_PAGE_IF_SENT], summary="Get your account details and notification preferences, including your About me intro.")
async def get_account(db: Database, actor: Account) -> AccountDetails:
    return await service_call(accounts_service.get_account(db, actor["userId"]))


@router.patch("/account", summary="Update your name, @username, email, notification preferences, city, About me intro, or who can find you.")
async def update_account(
    db: Database, who: CallerDep, actor: CurrentUser, form: AccountChanges, sent: PageSession = None, _: None = SAME_PAGE_IF_SENT
) -> Actor:
    return await service_call(accounts_service.update_account(db, actor, who.auth_kind, who.auth_session_key, sent, form))


@router.post(
    "/account/delete",
    dependencies=[tracks("account.deleted")],
    summary="Permanently delete your account and your juniors’ data. Needs the proof from the texted code.",
)
async def delete_account(request: Request, db: Database, who: CallerDep, actor: Account, form: DeleteAccountBody) -> AccountDeleted:
    request.state.leaving = await leaving_with(db, actor)
    await service_call(accounts_service.delete_account(db, actor, who.auth_session_key, form.proof))
    forget_caller(request)
    return {"deleted": True}


@router.post(
    "/account/delete/codes",
    dependencies=[QUEUES_NOTHING],
    summary="Text a 6-digit code to your verified mobile number, to prove it is you before deleting your account.",
)
async def send_delete_code(db: Database, who: CallerDep, actor: VerifiedAccount) -> PasswordCodeSent:
    return await service_call(deletion_proof_service.deletion_code_send(db, actor["userId"], who.auth_session_key, who.ip))


@router.post(
    "/account/delete/codes/verify", dependencies=[QUEUES_NOTHING], summary="Enter the 6-digit code. Returns a proof to send with the account deletion."
)
async def verify_delete_code(db: Database, who: CallerDep, actor: VerifiedAccount, form: PasswordCodeBody) -> ProofIssued:
    return await service_call(deletion_proof_service.deletion_code_verify(db, actor["userId"], who.auth_session_key, form.code))


@router.get("/account/delete/blockers", summary="What blocks deleting your account: bookings to cancel and payments to settle, and whose they are.")
async def list_delete_blockers(db: Database, actor: VerifiedAccount) -> DeleteBlockers:
    return await service_call(accounts_service.delete_blockers(db, actor["userId"]))


@router.post("/username-suggestions", openapi_extra=ONLY_READS, summary="A free @username made from a name, to pre-fill sign-up or Me.")
async def suggest_username(db: Database, actor: VerifiedAccount, form: SuggestUsernameBody) -> UsernameSuggestion:
    return {"username": await service_call(usernames_service.suggest_username(db, form.name, actor["userId"]))}


@router.put(
    "/level",
    dependencies=[tracks("level.set", keep=["playsTennis"])],
    summary="Answer the level step: your rating(s) or a level (tier), or that you don’t play.",
)
async def set_my_level(db: Database, actor: VerifiedAccount, form: MyLevel) -> Actor:
    return await service_call(accounts_service.set_account_level(db, actor, form.plays_tennis, form.level))


@router.put(
    "/password",
    dependencies=[tracks("password.set")],
    summary="Signed in: set your first password, or change it with your current one (not needed right after a reset code).",
)
async def set_password(db: Database, who: CallerDep, actor: AccountDuringReset, form: SetPasswordBody, _: None = SAME_PAGE_IF_SENT) -> PasswordNext:
    return {"next": (await service_call(sign_in_service.set_password(db, actor, form.password, who.token, form.current_password)))["next"]}


@router.post(
    "/password/proof",
    status_code=status.HTTP_201_CREATED,
    dependencies=[QUEUES_NOTHING],
    summary="Prove it is you with your current password, for changing it. Returns a proof to send with the new password.",
)
async def prove_password(db: Database, who: CallerDep, actor: CurrentUser, form: PasswordProofBody) -> ProofIssued:
    proven = await service_call(password_step_up.password_proof(db, actor["userId"], who.auth_session_key, who.ip, form.current_password))
    return {"proof": proven["proof"], "expiresAt": proven["expiresAt"]}


@router.post(
    "/password/codes",
    dependencies=[QUEUES_NOTHING],
    summary="Text a 6-digit code to your current verified mobile number, to prove it is you before changing your password.",
)
async def send_password_code(db: Database, who: CallerDep, actor: CurrentUser) -> PasswordCodeSent:
    sent = await service_call(password_step_up.password_code_send(db, actor["userId"], who.auth_session_key, who.ip))
    return {"phoneText": sent["phoneText"], "expiresAt": sent["expiresAt"], "resendAt": sent["resendAt"], "attemptsLeft": sent["attemptsLeft"]}


@router.post("/password/codes/verify", dependencies=[QUEUES_NOTHING], summary="Enter the 6-digit code. Returns a proof to send with the new password.")
async def verify_password_code(db: Database, who: CallerDep, actor: CurrentUser, form: PasswordCodeBody) -> ProofIssued:
    proven = await service_call(password_step_up.password_code_verify(db, actor["userId"], who.auth_session_key, form.code))
    return {"proof": proven["proof"], "expiresAt": proven["expiresAt"]}


@router.post("/password/change", dependencies=[QUEUES_NOTHING], summary="Signed in with a step-up proof: set a new password and sign out every other device.")
async def change_password(db: Database, who: CallerDep, actor: CurrentUser, form: ChangePasswordBody) -> PasswordChanged:
    changed = await service_call(password_step_up.change_password(db, actor["userId"], who.auth_session_key, form.proof, form.password))
    return {"changed": changed["changed"], "signedOutOtherDevices": changed["signedOutOtherDevices"]}


@router.post(
    "/phone-change",
    status_code=status.HTTP_201_CREATED,
    dependencies=[QUEUES_NOTHING],
    summary="Start changing your verified mobile number: send a code to the new number.",
)
async def start_phone_change(db: Database, who: CallerDep, actor: CurrentUser, form: StartPhoneChangeBody) -> CodeSent:
    sent = await service_call(phone_change.change_phone_start(db, actor["userId"], who.auth_session_key, who.ip, form.phone, form.current_password))
    return {
        "phone": sent["phone"],
        "phoneText": sent["phoneText"],
        "expiresAt": sent["expiresAt"],
        "resendAt": sent["resendAt"],
        "attemptsLeft": sent["attemptsLeft"],
    }


@router.post("/phone-change/resend", dependencies=[QUEUES_NOTHING], summary="Send a new code to the same new number for the change you started on this device.")
async def resend_phone_change_code(db: Database, who: CallerDep, actor: CurrentUser, form: PhoneBody) -> CodeSent:
    sent = await service_call(phone_change.change_phone_resend(db, actor["userId"], who.auth_session_key, who.ip, form.phone))
    return {
        "phone": sent["phone"],
        "phoneText": sent["phoneText"],
        "expiresAt": sent["expiresAt"],
        "resendAt": sent["resendAt"],
        "attemptsLeft": sent["attemptsLeft"],
    }


@router.post("/phone-change/verify", summary="Finish changing your mobile number with the 6-digit code.")
async def finish_phone_change(db: Database, who: CallerDep, actor: CurrentUser, form: VerifyPhoneChangeBody) -> PhoneSwapped:
    swapped = await service_call(phone_change.change_phone_verify(db, actor["userId"], who.auth_session_key, form.phone, form.code))
    return {"actor": swapped["actor"], "phone": swapped["phone"], "phoneText": swapped["phoneText"]}
