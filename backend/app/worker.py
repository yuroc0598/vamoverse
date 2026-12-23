import asyncio
import sys
from datetime import UTC, datetime, timedelta

from app.core import background, db, settings
from app.core.log import logger
from app.jobs import JOBS, run_job

LOCKS = {"frequent": 8123117, "hourly": 8123119}


def due(at: datetime) -> list[str]:
    return [name for name, now in (("frequent", at.minute % 5 == 0), ("hourly", at.minute == 7)) if now]


async def run_once(name: str) -> bool:
    try:
        async with db.only_runner(LOCKS[name]) as free:
            if free:
                await run_job(name)
            else:
                logger.warn("job.skipped", {"job": name})
        return True
    except Exception as error:
        logger.error("job.failed", {"job": name, "error": error})
        return False


async def serve() -> None:
    while True:
        now = datetime.now(UTC)
        next_minute = now.replace(second=0, microsecond=0) + timedelta(minutes=1)
        await asyncio.sleep((next_minute - now).total_seconds())
        for name in due(next_minute):
            await run_once(name)


async def main(names: list[str]) -> int:
    async with db.opened(settings.pool_size()):
        if not names:
            await serve()
        done = [await run_once(name) for name in names]
        await background.settle()
    return 0 if all(done) else 1


if __name__ == "__main__":
    unknown = [name for name in sys.argv[1:] if name not in JOBS]
    sys.exit(f"Unknown job {unknown[0]}. Known: {', '.join(JOBS)}" if unknown else asyncio.run(main(sys.argv[1:])))
