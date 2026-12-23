from collections.abc import Awaitable, Mapping
from typing import Any

from app.core.errors import AppError


async def invalid_input[T](answer: Awaitable[T]) -> T:
    try:
        return await answer
    except AppError as error:
        details: dict[str, Any] | None = error.details
        if error.code == "bad_request" and isinstance(details, Mapping) and "field" in details:
            raise AppError("invalid_input", error.message, error.details) from None
        raise
