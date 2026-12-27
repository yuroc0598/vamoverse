import base64

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core import settings

PURPOSE = b"vamoverse-calendar-sync-token-key-v1"


def token_key() -> bytes:
    given = settings.env("CALENDAR_TOKEN_KEY")
    if given:
        Fernet(given.encode())
        return given.encode()
    derived = HKDF(algorithm=hashes.SHA256(), length=32, salt=PURPOSE, info=b"calendar-sync-tokens").derive(settings.secret("AUTH_SECRET").encode())
    return base64.urlsafe_b64encode(derived)


def encrypt_token(plaintext: str) -> str:
    return Fernet(token_key()).encrypt(plaintext.encode()).decode()


def decrypt_token(ciphertext: str) -> str:
    return Fernet(token_key()).decrypt(ciphertext.encode()).decode()
