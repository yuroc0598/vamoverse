import re
from dataclasses import dataclass
from pathlib import Path

from app.openapi import document

Refused = tuple[int, str, str | None]

NOBODY: Refused = (401, "unauthorized", None)
NO_PHONE: Refused = (403, "forbidden", "phone_not_verified")
NO_PASSWORD: Refused = (403, "forbidden", "setup_required")
NO_LEVEL: Refused = (403, "forbidden", "level_required")
NOT_YOURS: Refused = (403, "forbidden", None)

UNFINISHED = {"phone not verified": NO_PHONE, "no password yet": NO_PASSWORD, "no level yet": NO_LEVEL}
REFUSED: dict[str, dict[str, Refused]] = {
    "anyone": {},
    "signed-in": {"nobody": NOBODY},
    "verified": {"nobody": NOBODY, "phone not verified": NO_PHONE},
    "user": {"nobody": NOBODY, **UNFINISHED},
    "booker": {"nobody": (401, "unauthorized", "sign_in_required"), **UNFINISHED},
    "coach": {"nobody": NOBODY, **UNFINISHED, "player": NOT_YOURS},
    "admin": {"nobody": NOBODY, **UNFINISHED, "player": NOT_YOURS, "coach": NOT_YOURS},
}


@dataclass(frozen=True)
class Operation:
    name: str
    who: str
    once: bool
    command: str
    method: str
    path: str

    @property
    def placeholders(self) -> list[str]:
        return re.findall(r"\{(\w+)\}", self.path)


def _read() -> list[Operation]:
    built = {operation["operationId"]: (method.upper(), path) for path, item in document()["paths"].items() for method, operation in item.items()}
    rows = [line.split() for line in (Path(__file__).parent / "operations.txt").read_text().splitlines()]
    assert {name for name, *_ in rows} == set(built), "tests/operations.txt lists every operation and who may call it"
    return [Operation(name, who, once == "once", command, *built[name]) for name, who, once, command in rows]


OPERATIONS = _read()
