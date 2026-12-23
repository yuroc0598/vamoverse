import hashlib
import json
from contextlib import suppress
from typing import Annotated

from fastapi import Depends, Header, Request, Response

from app.api.caller import CallerDep
from app.core.db import db, watch_writes
from app.core.errors import AppError, fail
from app.core.idempotency import Answer, Claim, claim, give_back, keep_answer
from app.core.log import logger

REPEATED = {
    "other_request": ("This key was already used for something else.", {"reason": "key_reused"}),
    "still_running": ("We’re still working on this. Give it a moment.", {"reason": "still_running", "retryAfterSeconds": 2}),
    "outcome_unknown": ("We can’t tell if this went through. Check before you try again.", {"reason": "outcome_unknown", "retryAfterSeconds": 30}),
}


UNKNOWN = fail.conflict(*REPEATED["outcome_unknown"]).body()
UNSURE = {"error": {**UNKNOWN["error"], "code": "internal"}}


class Repeated(Exception):
    def __init__(self, answer: Answer) -> None:
        super().__init__("This request was already answered")
        self.response = Response(answer.body, answer.status, {"Idempotency-Replayed": "true"}, "application/json")


async def _fingerprint(request: Request) -> str:
    body = await request.body()
    with suppress(ValueError):
        body = json.dumps(json.loads(body), sort_keys=True).encode()
    link = request.headers.get("x-link-token", "")
    return hashlib.sha256(b"\n".join([request.method.encode(), request.url.path.encode(), request.url.query.encode(), link.encode(), body])).hexdigest()


async def once(
    request: Request,
    who: CallerDep,
    key: Annotated[
        str,
        Header(
            alias="Idempotency-Key", min_length=8, max_length=64, description="One new key per wish. Send the same key again to repeat a lost request safely."
        ),
    ],
) -> str:
    if who.actor is None:
        return key
    wanted = Claim(who.actor["userId"], key)
    earlier = await claim(db, wanted, await _fingerprint(request))
    if isinstance(earlier, Answer):
        raise Repeated(earlier)
    if earlier:
        message, details = REPEATED[earlier]
        raise fail.conflict(message, details)
    request.state.claim = wanted
    request.state.written = watch_writes()
    return key


async def settle_claim(request: Request, *, response: Response | None = None, error: Exception | None = None) -> None:
    claimed: Claim | None = getattr(request.state, "claim", None)
    if claimed is None:
        return
    try:
        if response is not None:
            await keep_answer(db, claimed, Answer(response.status_code, bytes(response.body).decode()))
        elif isinstance(error, AppError) or not request.state.written.anything:
            await give_back(db, claimed)
        else:
            request.state.failure = UNSURE
            await keep_answer(db, claimed, Answer(409, json.dumps(UNKNOWN, ensure_ascii=False)))
    except Exception as trouble:
        logger.error("idempotency.failed", {"error": trouble})


Once = Annotated[str, Depends(once)]
ONCE = Depends(once)
