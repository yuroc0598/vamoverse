from typing import Literal, TypedDict

from fastapi import APIRouter, status

from app.api.caller import CallerDep
from app.api.deps import Account, AccountDuringReset, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.accounts.service.sign_out_proofs import mint_sign_out_proof
from app.domains.accounts.types import MintProofData, SignOutProof
from app.domains.devices.schemas import DeviceRegistration, DeviceRemoval
from app.domains.devices.service import devices

router = APIRouter(prefix="/devices", tags=["devices"], route_class=ApiRoute)


class DeviceAnswer(TypedDict):
    registered: Literal[True]
    signOutProof: SignOutProof | None


class RemovalAnswer(TypedDict):
    removed: bool


@router.post(
    "",
    dependencies=[ONCE],
    status_code=status.HTTP_201_CREATED,
    summary="Receive push notifications on this device. The reply carries a one-purpose sign-out proof for this registration.",
)
async def register_device(db: Database, actor: Account, who: CallerDep, wish: DeviceRegistration) -> DeviceAnswer:
    registration = await devices.register_device(db, actor["userId"], wish.token, wish.environment, who.auth_session_key)
    proof_data: MintProofData = {"sessionId": who.auth_session_key, "userId": actor["userId"], "authKind": who.auth_kind, "registration": registration}
    return {"registered": True, "signOutProof": await mint_sign_out_proof(db, proof_data)}


@router.post("/unregister", dependencies=[ONCE], summary="Stop push notifications on this device.")
async def unregister_device(db: Database, actor: AccountDuringReset, wish: DeviceRemoval) -> RemovalAnswer:
    return {"removed": await devices.unregister_device(db, actor["userId"], wish.token)}
