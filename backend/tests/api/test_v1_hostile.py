import asyncio
import json
from uuid import uuid4

import httpx

from app.core import db
from app.openapi import document
from tests import world
from tests.api.people import on_the_phone
from tests.operations import OPERATIONS, REFUSED, Operation

BUILT = {operation.name: operation for operation in OPERATIONS}
DOC = document()
COMPONENTS = DOC.get("components", {}).get("schemas", {})
POLICY = (401, 403)

INTERNAL = ("Traceback", "psycopg", "asyncpg", 'File "', ".py:", "Error(", "error(")
SENSITIVE = ("phone", "email", "token", "password", "address", "birthYear")


def _resolve(node: dict) -> dict:
    while "$ref" in node:
        node = COMPONENTS[node["$ref"].split("/")[-1]]
    return node


def _evil_for(schema: dict, name: str) -> list:
    schema = _resolve(schema)
    kind = schema.get("type")
    if kind == "string":
        out: list = [None, 42, True, "", "x" * 100000, "😀" * 200, "ok"]
        if "date" in name.lower() or schema.get("format") in ("date", "date-time"):
            out += ["2026-02-30", "not-a-date", "0000-00-00", 10**20]
        return out
    if kind == "integer":
        return [None, "x", 1.5, True, -1, 0, 10**30, -(10**30), ""]
    if kind == "number":
        return [None, "x", True, 10**400, ""]
    if kind == "boolean":
        return [None, "yes", 1, 0, "", []]
    if kind == "array":
        item = schema.get("items", {})
        return [None, {}, "x", "", [None] * 10000, [_evil_for(item, name)[0]]]
    if kind == "object":
        return [None, [], "x", "", {}]
    return [None, "x", 42, [], {}]


def _bodies(op: dict) -> list:
    try:
        content = op["requestBody"]["content"]
    except KeyError:
        return []
    schema = _resolve(content.get("application/json", {}).get("schema", {}))
    props = schema.get("properties", {})
    out: list = [{}, {"unknownField90210": 1}]
    for name, sub in list(props.items())[:6]:
        for evil in _evil_for(sub, name)[:4]:
            body = {"unknownField90210": 1}
            body[name] = evil
            out.append(body)
    return out[:25]


EVIL_IDS = ["null", "0", "-1", "99999999999999999999", "x" * 5000, "a/b", "a%2Fb", "%25", "'", '"', "bkg_x", "😀", "   ", "None", "undefined"]


def _paths(operation: Operation, pool: dict[str, str]) -> list[str]:
    template = operation.path
    if not operation.placeholders:
        return [template]
    first = operation.placeholders[0]
    rest = {name: pool.get(name, "bkg_nope") for name in operation.placeholders[1:]}
    out = []
    for evil in [pool.get(first, "bkg_nope"), pool.get(f"wrong_{first}", "bkg_nope"), *EVIL_IDS[:4]]:
        values = {first: evil, **rest}
        try:
            out.append(template.format_map(values))
        except KeyError:
            continue
    return out


def _check(answer: httpx.Response, where: str, problems: list[str]) -> None:
    if answer.status_code == 500:
        problems.append(f"{where}: 500 {answer.text[:200]}")
        return
    if answer.status_code == 204:
        return
    try:
        body = answer.json()
    except Exception:
        problems.append(f"{where}: {answer.status_code} not JSON {answer.text[:120]}")
        return
    if answer.status_code >= 400:
        error = body.get("error") if isinstance(body, dict) else None
        if not isinstance(error, dict) or not isinstance(error.get("code"), str) or not isinstance(error.get("message"), str):
            problems.append(f"{where}: {answer.status_code} wrong error shape {answer.text[:200]}")
            return
        if not error["message"].strip():
            problems.append(f"{where}: {answer.status_code} empty message")
        for marker in INTERNAL:
            if marker in error["message"]:
                problems.append(f"{where}: {answer.status_code} leaks internals {error['message'][:160]}")


async def _seed() -> dict[str, str]:
    coach = await world.coach()
    owner = await world.player("Uma Owner")
    lesson = await world.lesson(coach, kind="group", capacity=40, priceCents=500, methods=["cash"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(owner, session["id"], method="cash")
    booking = made["booking"]["id"]
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [owner["userId"]])
    return {
        "bookingId": booking,
        "sessionId": session["id"],
        "offeringId": lesson["offering"]["id"],
        "playerId": player["id"],
        "providerId": coach["providerId"],
        "userId": owner["userId"],
        "wrong_bookingId": session["id"],
        "wrong_sessionId": booking,
        "wrong_offeringId": booking,
        "wrong_playerId": booking,
    }


def _op_doc(operation: Operation) -> dict:
    return DOC["paths"][operation.path][operation.method.lower()]


async def test_hostile_inputs_never_500(api: httpx.AsyncClient) -> None:
    pool = await _seed()
    stranger = await world.player("Eve Stranger")
    guest = await on_the_phone(stranger)
    problems: list[str] = []
    for operation in BUILT.values():
        try:
            schema = _op_doc(operation)
        except KeyError:
            continue
        for path in _paths(operation, pool):
            answer = await api.request(operation.method, path, headers=guest)
            _check(answer, f"{operation.name} bare {path[-40:]}", problems)
        for body in _bodies(schema):
            path = operation.path.format_map({name: pool.get(name, "bkg_nope") for name in operation.placeholders})
            answer = await api.request(operation.method, path, headers={**guest, "Idempotency-Key": uuid4().hex}, json=body)
            _check(answer, f"{operation.name} body {str(body)[:60]}", problems)
    assert problems == [], "\n".join(problems[:20])


async def test_hostile_bytes_and_types(api: httpx.AsyncClient) -> None:
    pool = await _seed()
    stranger = await world.player("Eve Stranger")
    guest = await on_the_phone(stranger)
    problems: list[str] = []
    raw = [
        (b"{oops", "application/json"),
        (b"", "application/json"),
        (b"[1,2,3]", "application/json"),
        (b'"just a string"', "application/json"),
        (b"42", "application/json"),
        (b"null", "application/json"),
        (b'{"a": "\\ud800"}', "application/json"),
        (b'{"a": "\xf0\x9f\x98\x80"}', "application/json"),
        (b"<xml/>", "text/xml"),
        (b"name=x", "application/x-www-form-urlencoded"),
        (b"{\xff bad utf8", "application/json"),
        (b'{"a": "' + b"x" * 200000 + b'"}', "application/json"),
        (b"[" + b'{"a":1},' * 5000 + b'{"a":1}]', "application/json"),
    ]
    targets = [name for name in ("approveBooking", "createBooking", "updateAccount", "sendMessage") if name in BUILT]
    for name in targets:
        operation = BUILT[name]
        path = operation.path.format_map({key: pool.get(key, "bkg_nope") for key in operation.placeholders})
        for data, content_type in raw:
            answer = await api.request(operation.method, path, headers={**guest, "Idempotency-Key": uuid4().hex, "content-type": content_type}, content=data)
            _check(answer, f"{name} {content_type} {data[:20]!r}", problems)
    assert problems == [], "\n".join(problems[:20])


async def test_hostile_ids(api: httpx.AsyncClient) -> None:
    await _seed()
    stranger = await world.player("Eve Stranger")
    guest = await on_the_phone(stranger)
    problems: list[str] = []
    operation = BUILT["approveBooking"]
    template = operation.path
    for evil in EVIL_IDS:
        answer = await api.request("POST", template.format_map({"bookingId": evil}), headers={**guest, "Idempotency-Key": uuid4().hex}, json={})
        _check(answer, f"approveBooking id {evil[:30]!r}", problems)
    assert problems == [], "\n".join(problems[:20])


async def test_same_key_at_once(api: httpx.AsyncClient) -> None:
    pool = await _seed()
    stranger = await world.player("Eve Stranger")
    guest = await on_the_phone(stranger)
    problems: list[str] = []
    raced = 0
    for operation in BUILT.values():
        if not operation.once:
            continue
        path = operation.path.format_map({name: pool.get(name, "bkg_nope") for name in operation.placeholders})
        key = uuid4().hex
        first, second = await asyncio.gather(
            api.request(operation.method, path, headers={**guest, "Idempotency-Key": key}, json={}),
            api.request(operation.method, path, headers={**guest, "Idempotency-Key": key}, json={}),
        )
        raced += 1
        for answer in (first, second):
            _check(answer, f"{operation.name} race", problems)
        running = [a for a in (first, second) if a.status_code == 409 and a.json()["error"].get("details", {}).get("reason") == "still_running"]
        if len(running) == 1:
            continue
        if (first.status_code, first.content) == (second.status_code, second.content):
            continue
        problems.append(f"{operation.name} race differs: {first.status_code} vs {second.status_code}")
    assert raced > 100, f"only {raced} once operations raced"
    assert problems == [], "\n".join(problems[:20])


async def test_booking_create_same_key_race(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    lesson = await world.lesson(teacher, kind="group", capacity=1)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    first = await world.booked(await world.player("Full House"), session["id"])
    assert first["booking"]["status"] == "confirmed"
    racer = await world.player("Racy Rory")
    payer = await on_the_phone(racer)
    key = uuid4().hex
    one, two = await asyncio.gather(
        api.post("/v1/bookings", headers={**payer, "Idempotency-Key": key}, json={"sessionId": session["id"]}),
        api.post("/v1/bookings", headers={**payer, "Idempotency-Key": key}, json={"sessionId": session["id"]}),
    )
    assert {one.status_code, two.status_code} <= {201, 409}
    if one.status_code == two.status_code == 201:
        assert one.json()["booking"]["id"] == two.json()["booking"]["id"]
    rows = await db.db.query("SELECT count(*)::int n FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [session["id"], racer["userId"]])
    assert rows[0]["n"] <= 1


async def test_visitor_and_stranger_see_no_more(api: httpx.AsyncClient) -> None:
    pool = await _seed()
    stranger = await world.player("Eve Stranger")
    guest = await on_the_phone(stranger)
    leaked: list[str] = []
    for operation in BUILT.values():
        path = operation.path.format_map({name: pool.get(name, "bkg_nope") for name in operation.placeholders})
        for label, headers in (("visitor", {}), ("stranger", guest)):
            answer = await api.request(operation.method, path, headers=headers)
            if answer.status_code == 500:
                leaked.append(f"{operation.name} {label}: 500")
                continue
            if answer.status_code not in range(200, 300):
                continue
            try:
                body = answer.json()
            except Exception:
                continue
            found = [key for key in SENSITIVE if key.lower() in json.dumps(body).lower()]
            if label == "visitor" and found and "nobody" in REFUSED[operation.who]:
                leaked.append(f"{operation.name} visitor 2xx shows {found} (old app refused)")
            if label == "stranger" and found and "player" in REFUSED[operation.who]:
                leaked.append(f"{operation.name} stranger 2xx shows {found} (old app refused)")
    assert leaked == [], "\n".join(leaked[:20])
