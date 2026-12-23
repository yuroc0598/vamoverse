from typing import Any

from app.commands.registry import Context, command
from app.domains.accounts.service.sign_out_proofs import mint_sign_out_proof
from app.domains.accounts.types import MintProofData
from app.domains.devices.inputs import RegisterInput, UnregisterInput
from app.domains.devices.service import devices


@command(
    "devices.register",
    access="user",
    mutates=True,
    assistant=False,
    verified_phone="exempt",
    summary="Receive push notifications on this device (the native app sends its APNs token after you allow notifications). The reply carries signOutProof, a one-purpose proof for this app session and the exact registration this call wrote (null for a web session): see auth.signOutWithProof.",
)
async def register_device(ctx: Context, data: RegisterInput) -> Any:
    registration = await devices.register_device(ctx.db, ctx.user_id, data.token, data.environment, ctx.auth_session_key)
    proof_data: MintProofData = {"sessionId": ctx.auth_session_key, "userId": ctx.user_id, "authKind": ctx.auth_kind, "registration": registration}
    return {"registered": True, "signOutProof": await mint_sign_out_proof(ctx.db, proof_data)}


@command(
    "devices.unregister",
    access="user",
    mutates=True,
    assistant=False,
    verified_phone="exempt",
    summary="Stop push notifications on this device (on sign-out).",
)
async def unregister_device(ctx: Context, data: UnregisterInput) -> Any:
    return {"removed": await devices.unregister_device(ctx.db, ctx.user_id, data.token)}
