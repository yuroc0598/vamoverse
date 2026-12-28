import re
from collections.abc import Callable, Mapping
from typing import Any

from app.core import text
from app.shared.activity import clean_props, is_id

ID_KEY = re.compile(r"(?:[a-z][A-Za-z0-9]*Id|[a-z][A-Za-z0-9]*Ids)\Z", re.ASCII)
NESTED_KEY = re.compile(r"[a-z][A-Za-z0-9]{1,30}\Z", re.ASCII)


def _list(data: dict[str, Any], key: str) -> int:
    value = data.get(key)
    return len(value) if isinstance(value, list) else 0


def _collect_ids(source: Any, into: dict[str, Any], nested: bool = False) -> None:
    if not isinstance(source, dict):
        return
    for key, value in source.items():
        if ID_KEY.fullmatch(key):
            if key in into:
                continue
            if is_id(value) or (isinstance(value, list) and value and all(is_id(v) for v in value)):
                into[key] = value
        elif nested and NESTED_KEY.fullmatch(key) and isinstance(value, (dict, list)):
            if isinstance(value, dict):
                if is_id(value.get("id")) and f"{key}Id" not in into:
                    into[f"{key}Id"] = value["id"]
            elif key.endswith("s") and value and all(is_id(v.get("id") if isinstance(v, dict) else None) for v in value):
                plural = f"{key[:-1]}Ids"
                if plural not in into:
                    into[plural] = [v["id"] for v in value]


def _result_count(result: Any) -> int:
    if isinstance(result, list):
        return len(result)
    if not isinstance(result, dict):
        return 0
    return sum(len(v) for v in result.values() if isinstance(v, list))


def event_of(spec: Mapping[str, Any], i: dict[str, Any], result: Any) -> dict[str, Any]:
    raw: dict[str, Any] = {}
    _collect_ids(i, raw)
    _collect_ids(result, raw, not spec.get("results"))
    if spec.get("resultId") and isinstance(result, dict) and is_id(result.get("id")):
        raw[spec["resultId"]] = result["id"]
    for key in spec.get("keep") or []:
        if key in i:
            raw[key] = i[key]
    if spec.get("count") and isinstance(i.get(spec["count"]), list):
        raw["count"] = _list(i, spec["count"])
    if spec.get("text"):
        value = i.get(spec["text"])
        trimmed = text.trim(value) if isinstance(value, str) else ""
        raw["queryLength"] = text.length(trimmed)
        if spec["text"] == "query":
            raw["atQuery"] = trimmed.startswith("@")
    if spec.get("results"):
        raw["results"] = _result_count(result)
    extra: Callable[[dict[str, Any]], dict[str, Any]] | None = spec.get("extra")
    if extra is not None:
        raw.update(extra(i))
    event = spec["event"]
    return {"name": event(i) if callable(event) else event, "props": clean_props(raw, trusted_keys=True)}
