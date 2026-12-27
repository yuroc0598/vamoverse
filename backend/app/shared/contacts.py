from __future__ import annotations

import re
from typing import TypedDict

from app.core.text import trim
from app.core.whitespace import SPACE

_WS_INNER = re.escape(SPACE)
_EMAIL_ATOM = "[^" + _WS_INNER + ',;<>"]+'
_EMAIL = re.compile(_EMAIL_ATOM + "@" + _EMAIL_ATOM + "\\." + _EMAIL_ATOM)
_PHONE = re.compile("\\+?\\(?[0-9][0-9" + _WS_INNER + "().-]{8,}[0-9]")
_HEADER = re.compile(r"^name\b", re.IGNORECASE)
_SPLIT = re.compile(r"\r?\n")
_FIELD_SPLIT = re.compile(r"[,;\t]")
_STRIP_CHARS = re.compile(r'["<>]')
_NON_DIGITS = re.compile(r"[^0-9]")
_TEN_DIGITS = re.compile(r"1?[0-9]{10}")


class ContactRow(TypedDict):
    name: str
    email: str | None
    phone: str | None


class ParsedContacts(TypedDict):
    rows: list[ContactRow]
    skipped: list[str]


def parse_contacts(text: str) -> ParsedContacts:
    rows: list[ContactRow] = []
    skipped: list[str] = []
    for raw in _SPLIT.split(text):
        line = trim(raw)
        if not line or _HEADER.match(line):
            continue
        email_match = _EMAIL.search(line)
        email = email_match.group(0) if email_match else None
        without_email = _EMAIL.sub(" ", line, count=1)
        phone_match = _PHONE.search(without_email)
        found = phone_match.group(0).strip(SPACE) if phone_match else None
        phone = found if found and _TEN_DIGITS.fullmatch(_NON_DIGITS.sub("", found)) else None
        cleaned = _PHONE.sub(" ", without_email, count=1)
        parts = [_STRIP_CHARS.sub("", part).strip(SPACE) for part in _FIELD_SPLIT.split(cleaned)]
        name = " ".join(part for part in parts if part).strip(SPACE)
        if name and (email or phone):
            rows.append({"name": name, "email": email, "phone": phone})
        else:
            skipped.append(line)
    return {"rows": rows, "skipped": skipped}
