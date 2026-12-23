from typing import Annotated

from pydantic import BeforeValidator

from app.core.schemas import Input, Opt, Text, change, maximum, trim


class RequestInput(Input):
    request_id: str


class ScanInput(Input):
    code: Annotated[str, BeforeValidator(lambda value: value if isinstance(value, str) else "")] = ""


class ConnectionRequest(Input):
    user_id: str
    note: Annotated[str | None, Text(trim, maximum(300), change(lambda v: v or None))] = None


class ConnectionReport(Input):
    request_id: str
    reason: Opt[Annotated[str, Text(trim, maximum(500))]] = None
