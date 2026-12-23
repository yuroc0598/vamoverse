import base64
import re
import secrets

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core import settings

PREFIX = "q1_"
USER_ID = re.compile(r"usr_[a-f0-9]{32}", re.ASCII)
CODE = re.compile(r"q1_[A-Za-z0-9_-]{86}", re.ASCII)
NONCE_LENGTH = 12
_CONTEXT = b"vamo-adult-qr-v1"


def _key() -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=b"", info=_CONTEXT).derive(settings.secret("LINK_SECRET").encode())


def seal_adult_qr(user_id: str) -> str | None:
    if USER_ID.fullmatch(user_id) is None:
        return None
    nonce = secrets.token_bytes(NONCE_LENGTH)
    sealed = AESGCM(_key()).encrypt(nonce, user_id.encode("ascii"), _CONTEXT)
    return PREFIX + base64.urlsafe_b64encode(nonce + sealed).rstrip(b"=").decode("ascii")


def open_adult_qr(code: object) -> str | None:
    if not isinstance(code, str) or len(code) != 89 or CODE.fullmatch(code) is None:
        return None
    encoded = code[len(PREFIX) :]
    try:
        raw = base64.b64decode(encoded + "=" * (-len(encoded) % 4), altchars=b"-_", validate=True)
    except Exception:
        return None
    if base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii") != encoded:
        return None
    try:
        plain = AESGCM(_key()).decrypt(raw[:NONCE_LENGTH], raw[NONCE_LENGTH:], _CONTEXT).decode("utf-8")
    except Exception:
        return None
    return plain if USER_ID.fullmatch(plain) is not None else None
