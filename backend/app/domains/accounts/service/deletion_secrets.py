import hmac
import re
import secrets
from base64 import urlsafe_b64encode
from hashlib import sha256

from app.core import settings
from app.core.errors import AppError, fail
from app.domains.accounts.copy import DELETE_COPY

PROOF_MS = 10 * 60_000
PROOF_SHAPE = re.compile(r"\Adpw_[A-Za-z0-9_-]{43}\Z")


def _key() -> bytes:
    return hmac.new(settings.secret("AUTH_SECRET").encode(), b"vamo:account-delete:v1", sha256).digest()


def _keyed(label: str, *parts: str) -> str:
    return hmac.new(_key(), "\0".join([label, *parts]).encode(), sha256).hexdigest()


def proof_hash_of(user_id: str, proof: str) -> str:
    return _keyed("proof", user_id, proof)


def code_hash_of(user_id: str, phone: str, code: str) -> str:
    return _keyed("code", user_id, phone, code)


def mint_proof() -> str:
    return f"dpw_{urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b'=').decode()}"


def proof_invalid() -> AppError:
    return fail.forbidden(DELETE_COPY["proofInvalid"], {"reason": "proof_invalid"})


def proof_expired() -> AppError:
    return fail.forbidden(DELETE_COPY["proofExpired"], {"reason": "proof_expired"})


def session_of(session_id: str | None) -> str:
    if not session_id:
        raise proof_invalid()
    return session_id
