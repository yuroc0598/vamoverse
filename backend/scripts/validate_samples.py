import json
import sys
from pathlib import Path
from typing import Any, get_args

from pydantic import BaseModel, ValidationError

from tests.operations import all_routes

CALLS_OF_THE_APP = Path(__file__).resolve().parents[2] / "ios-native/VamoKit/Tests/VamoKitTests/V1/v1-operations.json"


def _body_of(route: Any) -> type[BaseModel] | None:
    given = route.body_field.field_info.annotation if route.body_field else None
    return next((kind for kind in (given, *get_args(given)) if isinstance(kind, type) and issubclass(kind, BaseModel)), None)


def _outside_the_body() -> dict[str, set[str]]:
    calls = [json.loads(line) for line in CALLS_OF_THE_APP.read_text().splitlines() if line]
    return {call["name"]: {field["name"] for field in call["fields"] if field["in"] != "body"} for call in calls}


def _fault(sample: Path, body: type[BaseModel] | None, outside: set[str]) -> str | None:
    try:
        given = {key: value for key, value in json.loads(sample.read_text()).items() if key not in outside}
        if body:
            body.model_validate(given)
        elif given:
            return "takes no body"
    except ValidationError as error:
        return "; ".join(f"{'.'.join(map(str, wrong['loc'])) or '(root)'}: {wrong['msg']}" for wrong in error.errors())
    except (ValueError, AttributeError) as error:
        return f"not a JSON object ({error})"
    return None


def main() -> int:
    samples, routes, outside = sorted(Path(sys.argv[1]).glob("*.json")), all_routes(), _outside_the_body()
    faults = 0
    for sample in samples:
        name = sample.name.split(".")[0]
        fault = _fault(sample, _body_of(routes[name]), outside[name]) if name in routes and name in outside else "no such operation"
        if fault:
            faults += 1
            print(f"{sample.name}: {fault}")
    print(f"{len(samples)} checked, {faults} failures")
    return 1 if faults else 0


if __name__ == "__main__":
    sys.exit(main())
