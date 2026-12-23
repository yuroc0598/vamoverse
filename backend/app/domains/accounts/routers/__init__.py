from collections.abc import Coroutine
from typing import Any, TypeVar

from app.core.errors import AppError

T = TypeVar("T")


async def service_call(call: Coroutine[Any, Any, T]) -> T:
    try:
        return await call
    except AppError as error:
        if error.code == "bad_request" and error.details and "field" in error.details:
            raise AppError("invalid_input", error.message, error.details) from error
        raise
