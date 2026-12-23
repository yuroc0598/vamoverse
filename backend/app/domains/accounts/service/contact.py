import re

from app.core.errors import fail
from app.core.text import trim

_NON_DIGITS = re.compile(r"\D", re.ASCII)


def normalize_email(email: str | None) -> str | None:
    trimmed = trim(email).lower() if email else ""
    return trimmed or None


def normalize_phone(phone: str | None) -> str | None:
    if not phone or not trim(phone):
        return None
    digits = _NON_DIGITS.sub("", phone)
    if trim(phone).startswith("+") and 8 <= len(digits) <= 15:
        return f"+{digits}"
    if len(digits) == 10:
        return f"+1{digits}"
    if len(digits) == 11 and digits.startswith("1"):
        return f"+{digits}"
    raise fail.bad_request("Enter a valid phone number.", {"reason": "invalid_phone"})
