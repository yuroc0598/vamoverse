import json
import os
import re
from typing import Any

import httpx

OUT = os.environ.get("COVERAGE_OUT")
ANSWERS = os.environ.get("COVERAGE_ANSWERS") == "1"


class RecordingTransport(httpx.AsyncBaseTransport):
    def __init__(self, inner: httpx.AsyncBaseTransport, out: str) -> None:
        self.inner = inner
        self.calls = os.open(out, os.O_APPEND | os.O_CREAT | os.O_WRONLY)

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        answer = await self.inner.handle_async_request(request)
        if request.url.path.startswith("/v1/"):
            call: dict[str, Any] = {"method": request.method, "path": request.url.path, "status": answer.status_code}
            body = await answer.aread() if ANSWERS else b""
            if body and "json" in answer.headers.get("content-type", ""):
                call["answer" if answer.is_success else "refusal"] = json.loads(body)
            os.write(self.calls, (json.dumps(call) + "\n").encode())
        return answer


def recorded(inner: httpx.AsyncBaseTransport) -> httpx.AsyncBaseTransport:
    return RecordingTransport(inner, OUT) if OUT else inner


def uncovered(calls: list[dict[str, Any]], paths: dict[str, Any]) -> list[str]:
    def matches(template: str, path: str) -> bool:
        return re.fullmatch(re.sub(r"\{(\w+)\}", r"[^/]+", template), path) is not None

    missing = []
    for template, operations in sorted(paths.items()):
        for method, operation in sorted(operations.items()):
            if not any(call["method"].lower() == method and 200 <= call["status"] < 300 and matches(template, call["path"]) for call in calls):
                missing.append(f"{method.upper()} {template} {operation.get('operationId', '')}")
    return missing
