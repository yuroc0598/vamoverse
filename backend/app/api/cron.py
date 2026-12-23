import hmac

from fastapi import APIRouter, Request, Response

from app.api.http import reply
from app.api.methods import MethodsRoute
from app.core import settings
from app.core.log import logger
from app.jobs import JOBS, run_job

router = APIRouter(route_class=MethodsRoute)


def _authorized(request: Request) -> bool:
    given = (request.headers.get("authorization") or "").encode()
    expected = f"Bearer {settings.secret('CRON_SECRET')}".encode()
    return hmac.compare_digest(given, expected)


@router.get("/api/cron/{job}")
async def run_cron(job: str, request: Request) -> Response:
    if not _authorized(request):
        return reply({"error": "Unauthorized"}, 401)
    if job not in JOBS:
        return reply({"error": "Unknown job"}, 404)
    try:
        return reply({"ok": True, "result": await run_job(job)})
    except Exception as error:
        logger.error("job.failed", {"job": job, "error": error})
        return reply({"error": "Job failed"}, 500)
