import asyncio
import hashlib
import hmac
import re
import secrets
from base64 import b64decode, b64encode

from app.core.errors import fail
from app.shared.wording import ERROR_REASONS

COMMON_PASSWORDS = frozenset(
    [
        "password",
        "password1",
        "password12",
        "password123",
        "passw0rd",
        "p@ssw0rd",
        "12345678",
        "123456789",
        "1234567890",
        "0123456789",
        "87654321",
        "11111111",
        "00000000",
        "12341234",
        "11223344",
        "12121212",
        "qwertyui",
        "qwertyuiop",
        "qwerty123",
        "qwerty12",
        "1q2w3e4r",
        "1qaz2wsx",
        "asdfghjk",
        "asdfasdf",
        "zxcvbnm1",
        "abcd1234",
        "abc12345",
        "abcdefgh",
        "iloveyou",
        "iloveyou1",
        "sunshine",
        "princess",
        "football",
        "baseball",
        "superman",
        "trustno1",
        "welcome1",
        "welcome123",
        "letmein1",
        "whatever",
        "starwars",
        "computer",
        "michelle",
        "jennifer",
        "charlie1",
        "mustang1",
        "shadow12",
        "master12",
        "dragon12",
        "monkey12",
        "changeme",
        "tennis12",
        "tennis123",
        "tennisball",
        "vamoverse",
        "vamoverse1",
        "vamoverse123",
    ]
)

MIN_PASSWORD = 8

SCRYPT = {"N": 16384, "r": 8, "p": 1}

_REPEATED = re.compile(r"\A(.)\1+\Z")


def same_secret(a: str, b: str) -> bool:
    left, right = a.encode(), b.encode()
    return len(left) == len(right) and hmac.compare_digest(left, right)


async def _derive(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    return await asyncio.to_thread(hashlib.scrypt, password.encode(), salt=salt, n=n, r=r, p=p, dklen=32)


async def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = await _derive(password, salt, SCRYPT["N"], SCRYPT["r"], SCRYPT["p"])
    return "$".join(["scrypt", str(SCRYPT["N"]), str(SCRYPT["r"]), str(SCRYPT["p"]), b64encode(salt).decode(), b64encode(derived).decode()])


async def password_matches(password: str, stored: str) -> bool:
    parts = stored.split("$")
    if len(parts) != 6 or parts[0] != "scrypt" or not parts[4] or not parts[5]:
        return False
    try:
        given = await _derive(password, b64decode(parts[4]), int(parts[1]), int(parts[2]), int(parts[3]))
    except (ValueError, OverflowError):
        return False
    return same_secret(b64encode(given).decode(), parts[5])


def check_password(password: str) -> None:
    if len(password) < MIN_PASSWORD:
        raise fail.bad_request(ERROR_REASONS["weak_password"], {"reason": "weak_password", "field": "password"})
    if password.lower() in COMMON_PASSWORDS or _REPEATED.search(password):
        raise fail.bad_request(ERROR_REASONS["common_password"], {"reason": "common_password", "field": "password"})
