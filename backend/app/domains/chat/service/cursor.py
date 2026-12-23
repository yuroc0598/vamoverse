import re
from typing import TypedDict

from app.core.errors import fail

CURSOR = re.compile(r"\A(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)~([A-Za-z0-9_]{1,80})\Z", re.ASCII)


class ParsedCursor(TypedDict):
    at: str
    id: str


def parse_cursor(after: str | None) -> ParsedCursor | None:
    if not after:
        return None
    found = CURSOR.search(after)
    if not found:
        raise fail.bad_request("That page link is not valid.")
    return {"at": found.group(1), "id": found.group(2)}
