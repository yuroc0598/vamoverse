import re

from app.openapi import document
from tests.operations import OPERATIONS

METHODS = ("get", "post", "put", "patch", "delete")
CAMEL = re.compile(r"^[a-z][a-zA-Z0-9]*$")
OLD_NAME = re.compile(r"[a-z]+\.[a-zA-Z]+")


def _routes() -> list[tuple[str, str, dict]]:
    spec = document()
    return [(method, path, op) for path, item in spec["paths"].items() for method, op in item.items() if method in METHODS]


def test_every_route_has_one_plain_tag() -> None:
    for method, path, op in _routes():
        assert len(op.get("tags", [])) == 1, (method, path)
        assert re.fullmatch(r"[a-z]+(?:-[a-z]+)*", op["tags"][0]), (method, path, op["tags"])


def test_operation_names_are_unique_camel_case() -> None:
    seen: set[str] = set()
    for _, _, op in _routes():
        name = op["operationId"]
        assert CAMEL.match(name), name
        assert name not in seen, name
        seen.add(name)


def test_summaries_are_plain_sentences() -> None:
    for method, path, op in _routes():
        summary = op.get("summary") or ""
        assert summary and summary.endswith("."), (method, path)
        assert not OLD_NAME.search(summary), (method, path, summary)


def test_sent_names_are_camel_case() -> None:
    spec = document()
    for method, path, op in _routes():
        for param in op.get("parameters", []):
            if param["in"] in ("path", "query", "header") and param["name"] not in ("Idempotency-Key", "X-Page-Session", "X-Link-Token"):
                assert CAMEL.match(param["name"]), (method, path, param["name"])
        body = (op.get("requestBody", {}).get("content", {}).get("application/json", {}).get("schema", {}) or {}).get("$ref", "")
        if body:
            name = body.split("/")[-1]
            stack = [spec["components"]["schemas"][name]]
            seen = {name}
            while stack:
                schema = stack.pop()
                for prop, value in (schema.get("properties") or {}).items():
                    assert CAMEL.match(prop), (method, path, prop)
                    for ref in [value.get("$ref"), (value.get("items") or {}).get("$ref")]:
                        if ref and ref.split("/")[-1] not in seen:
                            seen.add(ref.split("/")[-1])
                            stack.append(spec["components"]["schemas"][ref.split("/")[-1]])


def test_idempotency_key_matches_the_decided_list() -> None:
    keyed = set()
    for method, _, op in _routes():
        if method == "post" and any(param.get("name") == "Idempotency-Key" for param in op.get("parameters", [])):
            keyed.add(op.get("operationId"))
    wants = {operation.name for operation in OPERATIONS if operation.method == "POST" and operation.once}
    assert keyed == wants, sorted(keyed ^ wants)


def test_growing_lists_page_and_short_lists_say_so() -> None:
    for method, path, op in _routes():
        response = op.get("responses", {}).get("200", {}).get("content", {}).get("application/json", {}).get("schema", {}) or {}
        names = [(response.get("$ref", "")).split("/")[-1]]
        names += [(branch.get("$ref", "")).split("/")[-1] for branch in response.get("anyOf", []) + response.get("oneOf", [])]
        names = [name for name in names if name]
        params = {param["name"] for param in op.get("parameters", []) if param["in"] == "query"}
        if names and all(name.startswith("Page_") for name in names):
            assert {"limit", "cursor"} <= params, (method, path)
        elif names and all(name.startswith("Complete_") for name in names):
            assert "cursor" not in params, (method, path)
        elif method == "get" and (response.get("type") == "array" or not names):
            raise AssertionError((method, path, "a growing list answers bare"))


def test_success_codes_stay_in_their_lane() -> None:
    for method, path, op in _routes():
        codes = set(op.get("responses", {}))
        if method == "get":
            assert codes & {"201", "204"} == set(), (method, path)
        if method == "delete":
            assert "201" not in codes, (method, path)
