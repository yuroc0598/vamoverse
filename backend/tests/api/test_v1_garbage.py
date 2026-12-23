import json
import re
from itertools import count
from typing import Any
from urllib.parse import quote

import httpx
import pytest

from app.core import db
from app.openapi import document
from tests import world
from tests.api.people import on_the_phone

ODD = [
    None,
    42,
    -1,
    10**30,
    4.5,
    True,
    "",
    "x",
    "a\0b",
    "\ud800",
    "9999-12-31",
    "0001-01-01",
    "0001-01-01T00:00:00+14:00",
    [],
    [[]],
    [{}],
    ["x", 1],
    {},
    {"\0": "\0"},
]
_keys = count(1)


def _odd_body(schema: dict[str, Any] | None, value: object) -> dict[str, Any]:
    names = document()["components"]["schemas"][schema["$ref"].split("/")[-1]].get("properties", {}) if schema and "$ref" in schema else {}
    return dict.fromkeys(names, value)


@pytest.mark.parametrize("method", ["get", "post", "put", "patch", "delete"])
async def test_nonsense_is_refused_and_never_an_error_of_the_server(api: httpx.AsyncClient, method: str) -> None:
    broken, stopped = [], 0
    for path, operations in document()["paths"].items():
        if method not in operations or path.startswith("/v1/assistant"):
            continue
        operation = operations[method]
        coach = await on_the_phone(await world.coach(operation["operationId"]))
        schema = operation.get("requestBody", {}).get("content", {}).get("application/json", {}).get("schema")
        query = [field["name"] for field in operation.get("parameters", []) if field["in"] == "query"]
        for value in ODD:
            word = value if isinstance(value, str) else json.dumps(value)
            address = re.sub(r"\{\w+\}", quote(word, safe="", errors="replace") or "-", path)
            asked = "&".join(f"{name}={quote(word, safe='', errors='replace')}" for name in query)
            await db.db.query("DELETE FROM rate_limits")
            answer = await api.request(
                method.upper(),
                f"{address}?{asked}" if asked else address,
                headers={**coach, "Idempotency-Key": f"nonsense-{next(_keys):06}", "Content-Type": "application/json"},
                content=json.dumps(_odd_body(schema, value)).encode() if schema else None,
            )
            stopped += answer.status_code == 429
            if answer.status_code >= 500:
                broken.append((operation["operationId"], value, answer.text[:120]))
    assert (broken, stopped) == ([], 0)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("repeatWeekdays", [[]]),
        ("repeatWeekdays", [{}]),
        ("repeatWeekdays", ["x", 1]),
        ("levelTiers", [[]]),
        ("startDate", "9999-12-31"),
        ("startDate", "0001-01-01"),
    ],
)
async def test_a_lesson_with_nonsense_in_one_field_is_refused(api: httpx.AsyncClient, field: str, value: object) -> None:
    coach = await on_the_phone(await world.coach())
    wish = {"kind": "group", "title": "Clinic", "capacity": 4, "priceCents": 0, "startDate": world.in_days(3), "startTime": "18:00", "durationMinutes": 60}
    answer = await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": f"nonsense-{next(_keys):06}"}, json={**wish, field: value})
    assert (answer.status_code, answer.json()["error"]["code"]) == (422, "invalid_input")


async def test_a_court_without_a_name_is_not_found(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    wish = {
        "kind": "group",
        "title": "Clinic",
        "capacity": 4,
        "priceCents": 0,
        "startDate": world.in_days(3),
        "startTime": "18:00",
        "durationMinutes": 60,
        "courtId": "",
    }
    answer = await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": f"nonsense-{next(_keys):06}"}, json=wish)
    assert (answer.status_code, answer.json()["error"]["message"]) == (404, "Court not found.")
