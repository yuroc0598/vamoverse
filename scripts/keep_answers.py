import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

KEPT = ROOT / "ios-native/VamoKit/Tests/VamoKitTests/V1/v1-answers.txt"
REFUSED = KEPT.with_name("v1-refusals.txt")
KNOWN_ID = r"[a-z]{2,5}_[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
SECRET = re.compile(rf"(?<![\w-])(?!(?:{KNOWN_ID})(?![\w-]))[\w-]{{32,}}")


def traits(value: Any, at: str = "") -> set[str]:
    if isinstance(value, dict):
        return {f"{at}{{}}"}.union(*(traits(part, f"{at}.{name}") for name, part in value.items()))
    if isinstance(value, list):
        return {f"{at}[{len(value) and 'some'}]"}.union(*(traits(part, f"{at}[]") for part in value))
    return {f"{at}:{type(value).__name__}"}


def operations() -> list[tuple[str, re.Pattern[str], str]]:
    from app.openapi import document

    found = [(path, method, operation) for path, methods in document()["paths"].items() for method, operation in methods.items()]
    found.sort(key=lambda one: one[0].count("{"))
    return [(method.upper(), re.compile(re.sub(r"\{\w+\}", "[^/]+", path)), operation["operationId"]) for path, method, operation in found]


def fewest(answers: list[Any]) -> list[Any]:
    known = sorted(((traits(answer), answer) for answer in answers), key=lambda one: len(json.dumps(one[1])))
    missing = set[str]().union(*(has for has, _ in known))
    kept = []
    while missing:
        has, answer = max(known, key=lambda one: len(one[0] & missing) / len(json.dumps(one[1])) ** 0.5)
        missing -= has
        kept.append(answer)
    return kept


def for_the_website(call: dict[str, Any]) -> bool:
    return call["path"].startswith("/v1/auth/") and isinstance(call["answer"], dict) and call["answer"].get("session", True) is None


def brings_something_fresh(refusal: dict[str, Any]) -> bool:
    details = refusal.get("error", {}).get("details")
    return isinstance(details, dict) and any(isinstance(part, dict) for part in details.values())


def keep(file: Path, found: dict[str, dict[str, Any]]) -> None:
    with file.open("w") as out:
        for name in sorted(found):
            for answer in fewest(list(found[name].values())):
                text = json.dumps(answer, ensure_ascii=False, separators=(",", ":"))
                out.write(f"{name} {SECRET.sub(lambda secret: 'a' * len(secret[0]), text)}\n")
    print(f"{file.name}: {len(found)} operations")


def main(files: list[str]) -> None:
    rules = operations()
    answers: dict[str, dict[str, Any]] = defaultdict(dict)
    refusals: dict[str, dict[str, Any]] = defaultdict(dict)
    for calls in files:
        with open(calls) as lines:
            for line in lines:
                call = json.loads(line)
                if "answer" in call and not for_the_website(call):
                    kept, body = answers, call["answer"]
                elif "refusal" in call and brings_something_fresh(call["refusal"]):
                    kept, body = refusals, call["refusal"]
                else:
                    continue
                name = next(name for method, path, name in rules if method == call["method"] and path.fullmatch(call["path"]))
                kept[name].setdefault(json.dumps(sorted(traits(body))), body)
    keep(KEPT, answers)
    keep(REFUSED, refusals)


if __name__ == "__main__":
    main(sys.argv[1:])
