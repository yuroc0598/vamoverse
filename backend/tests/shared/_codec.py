from __future__ import annotations

import json
import math
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic.alias_generators import to_snake

VECTORS = Path(__file__).resolve().parent.parent / "vectors"


def decode(value: Any) -> Any:
    if isinstance(value, dict):
        if set(value) == {"$date"}:
            moment = datetime.fromisoformat(str(value["$date"]).replace("Z", "+00:00"))
            if moment.tzinfo is None:
                moment = moment.replace(tzinfo=UTC)
            return moment.astimezone(UTC).replace(microsecond=(moment.microsecond // 1000) * 1000)
        if set(value) == {"$undef"}:
            return None
        if set(value) == {"$nan"}:
            return float("nan")
        if set(value) == {"$inf"}:
            return math.inf if value["$inf"] > 0 else -math.inf
        if set(value) == {"$throw"}:
            return value
        return {k: decode(v) for k, v in value.items()}
    if isinstance(value, list):
        return [decode(v) for v in value]
    return value


def encode(value: Any) -> Any:
    if isinstance(value, datetime):
        moment = value.astimezone(UTC)
        return {"$date": moment.strftime("%Y-%m-%dT%H:%M:%S") + "." + str(moment.microsecond // 1000).rjust(3, "0") + "Z"}
    if isinstance(value, float):
        if math.isnan(value):
            return {"$nan": True}
        if math.isinf(value):
            return {"$inf": 1 if value > 0 else -1}
        return value
    if isinstance(value, dict):
        return {k: encode(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [encode(v) for v in value]
    return value


def same(got: Any, want: Any) -> bool:
    if isinstance(want, float) and math.isnan(want):
        return isinstance(got, float) and math.isnan(got)
    if isinstance(got, bool) or isinstance(want, bool):
        return type(got) is type(want) and got == want
    if isinstance(got, datetime) and isinstance(want, datetime):
        return got == want
    if isinstance(got, dict) and isinstance(want, dict):
        return set(got) == set(want) and all(same(got[k], want[k]) for k in want)
    if isinstance(got, list) and isinstance(want, list):
        return len(got) == len(want) and all(same(a, b) for a, b in zip(got, want, strict=True))
    if isinstance(got, (int, float)) and isinstance(want, (int, float)):
        return got == want
    return got == want


def run_table(calls: dict[str, Callable[..., Any]], name: str) -> None:
    table = json.loads((VECTORS / (name + ".json")).read_text(encoding="utf-8"))
    failures: list[str] = []
    counts: dict[str, int] = {}
    for fn, cases in table.items():
        if fn not in calls:
            failures.append(fn + ": no python implementation wired")
            continue
        counts[fn] = len(cases)
        for i, case in enumerate(cases):
            args = [decode(a) for a in case["args"]]
            kwargs = {k: decode(v) for k, v in case.get("kwargs", {}).items()}
            want = decode(case["want"])
            try:
                got = calls[fn](*args, **kwargs)
            except Exception as err:
                if isinstance(want, dict) and set(want) == {"$throw"}:
                    continue
                failures.append(fn + "#" + str(i) + ": raised " + repr(err) + " for " + json.dumps(case["args"], default=str)[:160])
                continue
            if isinstance(want, dict) and set(want) == {"$throw"}:
                failures.append(fn + "#" + str(i) + ": expected throw, got " + json.dumps(got, default=str)[:160])
            elif not same(got, want):
                failures.append(fn + "#" + str(i) + ": got " + json.dumps(got, default=str)[:200] + " want " + json.dumps(want, default=str)[:200])
    summary = ", ".join(fn + "=" + str(counts.get(fn, 0)) for fn in sorted(counts))
    print(name + " vectors per function: " + summary)
    assert not failures, name + " mismatches (" + str(len(failures)) + "):\n" + "\n".join(failures[:40])


def keywords(run: Callable[..., Any]) -> Callable[[dict[str, Any]], Any]:
    return lambda given: run(**{to_snake(key): value for key, value in given.items()})
