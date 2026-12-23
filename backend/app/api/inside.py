from dataclasses import dataclass
from functools import lru_cache
from typing import Any
from urllib.parse import quote

import httpx
from fastapi import FastAPI
from starlette.types import Receive, Scope, Send

from app.api.caller import Caller
from app.core.errors import AppError, fail

LINK_TOKEN = "X-Link-Token"


@dataclass(frozen=True)
class Operation:
    name: str
    method: str
    path: str
    summary: str
    fields: dict[str, Any]
    required: list[str]
    places: dict[str, str]
    changes: bool
    for_coaches: bool


def _whole(schema: Any, shapes: dict[str, Any]) -> Any:
    if isinstance(schema, list):
        return [_whole(part, shapes) for part in schema]
    if not isinstance(schema, dict):
        return schema
    here = {key: _whole(value, shapes) for key, value in schema.items() if key not in ("$ref", "discriminator")}
    return {**_whole(shapes[schema["$ref"].rsplit("/", 1)[-1]], shapes), **here} if "$ref" in schema else here


def _operation(path: str, method: str, shown: dict[str, Any], shapes: dict[str, Any]) -> Operation:
    fields: dict[str, Any] = {}
    required: list[str] = []
    places: dict[str, str] = {}
    for parameter in shown.get("parameters", []):
        if parameter["in"] == "header" and parameter["name"] != LINK_TOKEN:
            continue
        name = "token" if parameter["name"] == LINK_TOKEN else parameter["name"]
        about = {"description": parameter["description"]} if "description" in parameter else {}
        fields[name], places[name] = {**about, **_whole(parameter["schema"], shapes)}, parameter["in"]
        required += [name] if parameter["required"] else []
    if "requestBody" in shown:
        whole = _whole(shown["requestBody"]["content"]["application/json"]["schema"], shapes)
        body = next(shape for shape in whole.get("anyOf", [whole]) if "properties" in shape)
        fields |= body["properties"]
        places |= dict.fromkeys(body["properties"], "body")
        required += body.get("required", [])
    return Operation(
        name=shown["operationId"],
        method=method,
        path=path,
        summary=shown["summary"],
        fields=fields,
        required=required,
        places=places,
        changes=method != "get" and not shown.get("x-only-reads"),
        for_coaches=any("coach" in scopes for way in shown.get("security", []) for scopes in way.values()),
    )


@lru_cache(maxsize=1)
def _operations(app: FastAPI) -> dict[str, Operation]:
    described = app.openapi()
    shapes = described["components"]["schemas"]
    every = [_operation(path, method, shown, shapes) for path, methods in described["paths"].items() for method, shown in methods.items()]
    return {operation.name: operation for operation in every}


@dataclass(frozen=True)
class OwnApi:
    app: FastAPI
    who: Caller

    def operation(self, name: str) -> Operation | None:
        return _operations(self.app).get(name)

    async def run(self, name: str, given: dict[str, Any], key: str | None = None) -> Any:
        operation = _operations(self.app)[name]
        sent: dict[str, dict[str, Any]] = {"path": {}, "query": {}, "header": {}, "body": {}}
        for field, place in operation.places.items():
            if given.get(field) is not None or (place == "body" and field in given):
                sent[place][field] = given[field]
        path = operation.path
        for field, value in sent["path"].items():
            if "/" in str(value):
                raise fail.not_found(field.removesuffix("Id").capitalize())
            path = path.replace(f"{{{field}}}", quote(str(value), safe=""))
        headers = {LINK_TOKEN: str(sent["header"]["token"])} if sent["header"] else {}
        if key is not None:
            headers["Idempotency-Key"] = key

        async def as_this_person(scope: Scope, receive: Receive, send: Send) -> None:
            person = Caller(actor=self.who.actor, ip=self.who.ip, client=self.who.client)
            await self.app({**scope, "state": {"inside": person}}, receive, send)

        inside = httpx.ASGITransport(app=as_this_person, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=inside, base_url="http://inside") as client:
            answer = await client.request(
                operation.method, path, params=sent["query"], headers=headers, json=sent["body"] if "body" in operation.places.values() else None
            )
        if answer.is_success:
            return answer.json() if answer.content else None
        refused = answer.json()["error"]
        raise AppError(refused["code"], refused["message"], refused.get("details"))
