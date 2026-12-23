from __future__ import annotations

import re
import secrets
from hashlib import sha256
from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.domains.accounts.repo import sign_out_proofs as repo
from app.domains.accounts.service.passwords import same_secret

if TYPE_CHECKING:
    from app.domains.accounts.types import MintProofData, SignOutProof

INVALID_SIGN_OUT_PROOF = "invalid_sign_out_proof"
PROOF_SECONDS = 30 * 24 * 60 * 60
KEPT_PER_SESSION = 3
SHAPE = re.compile(r"\A(sop_[0-9a-f]{32})-([0-9a-f]{64})\Z")


def _hash_of(secret: str) -> str:
    return sha256(secret.encode()).hexdigest()


def _invalid() -> AppError:
    return fail.bad_request("This sign-out link can’t be used.", {"reason": INVALID_SIGN_OUT_PROOF})


async def mint_sign_out_proof(_db: Db, data: MintProofData) -> SignOutProof | None:
    if data.get("authKind") != "app" or not data.get("sessionId"):
        return None
    session_id = data["sessionId"]
    async with tx() as t:
        await t.query(repo.LOCK, [f"sign-out-proof:{session_id}"])
        session = await maybe_one(t, repo.LIVE_SESSION, [session_id, data["userId"]])
        if session is None:
            return None
        expires_at = clock.from_ms(min(clock.ms(clock.now()) + PROOF_SECONDS * 1000, clock.ms(session["refreshExpiresAt"])))
        proof_id = new_id("sop")
        secret = secrets.token_bytes(32).hex()
        await t.query(repo.INSERT_PROOF, [proof_id, session_id, data["userId"], _hash_of(secret), data.get("registration"), expires_at])
        await t.query(repo.PRUNE_SESSION_PROOFS, [session_id, KEPT_PER_SESSION])
        return {"proof": f"{proof_id}-{secret}", "expiresAt": clock.iso(expires_at)}


async def redeem_sign_out_proof(_db: Db, proof: str) -> None:
    match = SHAPE.match(proof)
    if not match:
        raise _invalid()
    async with tx() as t:
        row = await maybe_one(t, repo.FIND_PROOF, [match.group(1)])
        if row is None or not same_secret(_hash_of(match.group(2)), row["secretHash"]):
            outcome = "invalid"
        elif row["used"]:
            outcome = "done"
        elif row["expired"]:
            outcome = "invalid"
        else:
            await t.query(repo.LOCK_SESSION, [row["sessionId"], row["userId"]])
            await t.query(repo.REVOKE_SESSION, [row["sessionId"], row["userId"]])
            if row["registration"]:
                await t.query(repo.DELETE_DEVICE, [row["registration"], row["userId"]])
            await t.query(repo.MARK_USED, [match.group(1)])
            outcome = "done"
    if outcome == "invalid":
        raise _invalid()


async def prune_sign_out_proofs(db: Db) -> int:
    return len(await db.query(repo.PRUNE))
