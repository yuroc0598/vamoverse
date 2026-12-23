from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any, NoReturn

from pydantic import ValidationError
from pydantic_core import PydanticCustomError

type Path = tuple[str | int, ...]


@dataclass(frozen=True)
class Issue:
    message: str | None = None
    path: Path = ()
    params: Mapping[str, Any] = field(default_factory=dict)
    hard: bool = False


def refuse_all(issues: Sequence[Issue]) -> NoReturn:
    raise PydanticCustomError("app", "refused", {"issues": list(issues)})


def refuse(message: str | None = None, *path: str | int, **params: Any) -> NoReturn:
    refuse_all([Issue(message, path, params)])


def refuse_type(message: str | None = None) -> NoReturn:
    refuse_all([Issue(message, hard=True)])


def _locate(error: Any, body: Any) -> tuple[Path, tuple[Path, str] | None]:
    path: list[str | int] = []
    branch = None
    here = body
    for at, part in enumerate(error["loc"]):
        if isinstance(here, dict) and part in here:
            path.append(part)
            here = here[part]
        elif isinstance(here, list) and isinstance(part, int):
            path.append(part)
            here = here[part] if part < len(here) else None
        elif error["type"] in ("missing", "app") and str(part).isidentifier() and at == len(error["loc"]) - 1 and isinstance(here, dict):
            path.append(part)
        else:
            branch = (tuple(path), str(part))
    return tuple(path), branch


def issues_of(error: ValidationError, body: Any) -> list[Issue]:
    found: list[tuple[Path, tuple[Path, str] | None, list[Issue]]] = []
    strict: set[Path] = set()
    for item in error.errors():
        path, branch = _locate(item, body)
        if item["type"] == "extra_forbidden":
            if path[:-1] not in strict:
                strict.add(path[:-1])
                found.append((path[:-1], branch, [Issue(None, path[:-1])]))
            continue
        if item["type"] in ("union_tag_invalid", "union_tag_not_found"):
            path = (*path, item["ctx"]["discriminator"].strip("'"))
        given: list[Issue] = item.get("ctx", {}).get("issues") or [Issue(hard=True)]
        found.append((path, branch, [replace(issue, path=(*path, *issue.path)) for issue in given]))
    branches: dict[Path, set[str]] = {}
    for _, branch, _ in found:
        if branch:
            branches.setdefault(branch[0], set()).add(branch[1])
    out: list[Issue] = []
    merged: set[Path] = set()
    for _, branch, issues in found:
        if branch and len(branches[branch[0]]) > 1:
            if branch[0] not in merged:
                merged.add(branch[0])
                out.append(Issue(None, branch[0], hard=True))
        else:
            out += issues
    return out
