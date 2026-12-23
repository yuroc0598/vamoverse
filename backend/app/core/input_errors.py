from typing import Any

from pydantic import BaseModel, ValidationError

from app.core.errors import AppError, fail
from app.core.issues import issues_of
from app.shared.wording import ERROR_REASONS


def invalid_input(error: ValidationError, body: Any) -> AppError:
    issues = issues_of(error, body)
    first, field = issues[0], ".".join(str(part) for part in issues[0].path)
    message = first.message or ERROR_REASONS["invalid_input"]
    if first.params.get("reason"):
        return fail.bad_request(message, {**first.params, "field": field})
    form: list[str] = []
    fields: dict[str, list[str]] = {}
    for issue in issues:
        (fields.setdefault(str(issue.path[0]), []) if issue.path else form).append(issue.message or ERROR_REASONS["invalid_input"])
    return fail.bad_request(message, {"formErrors": form, "fieldErrors": fields, "field": field})


def body_from[M: BaseModel](model: type[M], given: dict[str, Any]) -> M:
    try:
        return model.model_validate(given)
    except ValidationError as error:
        raise invalid_input(error, given) from error
