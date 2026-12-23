from __future__ import annotations

import re

from app.core.text import trim

_OTHER_NANP = frozenset(
    [
        "242",
        "246",
        "264",
        "268",
        "284",
        "340",
        "345",
        "441",
        "473",
        "649",
        "658",
        "664",
        "670",
        "671",
        "684",
        "721",
        "758",
        "767",
        "784",
        "809",
        "829",
        "849",
        "868",
        "869",
        "876",
    ]
)
_NOT_MOBILE = frozenset(["800", "833", "844", "855", "866", "877", "888", "900"])
_FORMAT = re.compile(r"^\+1([0-9]{3})([0-9]{3})([0-9]{4})$")
_NATIONAL = re.compile(r"^[2-9][0-9]{2}[2-9][0-9]{6}$")
_NON_DIGIT = re.compile(r"[^0-9]")


def format_phone(phone: str | None) -> str | None:
    if not phone:
        return None
    match = _FORMAT.match(phone)
    return "(" + match.group(1) + ") " + match.group(2) + "-" + match.group(3) if match else phone


def to_north_american_phone(raw: str) -> str | None:
    trimmed = trim(raw)
    digits = _NON_DIGIT.sub("", trimmed)
    national: str | None = None
    if len(digits) == 10 and not trimmed.startswith("+"):
        national = digits
    elif len(digits) == 11 and digits.startswith("1"):
        national = digits[1:]
    if national is None or not _NATIONAL.match(national):
        return None
    area = national[:3]
    if area.endswith("11") or area in _OTHER_NANP or area in _NOT_MOBILE:
        return None
    return "+1" + national
