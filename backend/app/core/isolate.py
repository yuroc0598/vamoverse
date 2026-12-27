from collections.abc import Awaitable, Callable, Iterable
from typing import Any

from app.core.db import LeaseLost, mine
from app.core.log import logger


async def for_each_isolated[T](items: Iterable[T], event: str, key: Callable[[T], str], run: Callable[[T], Awaitable[Any]]) -> int:
    failures = 0
    for item in items:
        try:
            await run(item)
        except Exception as error:
            failures += 1
            logger.error(event, {"item": key(item), "error": error})
    return failures


async def isolated_step(job: str, step: str, run: Callable[[], Awaitable[Any]]) -> Any:
    if not await mine():
        raise LeaseLost(f"{job}.{step}")
    try:
        return await run()
    except LeaseLost:
        raise
    except Exception as error:
        logger.error("job.step_failed", {"job": job, "step": step, "error": error})
        return {"failed": True}
