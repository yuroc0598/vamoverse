from typing import Literal, NamedTuple

from app.core.db import Db, maybe_one

CLAIM = "INSERT INTO api_requests (user_id, key, fingerprint) VALUES ($1, $2, $3) ON CONFLICT (user_id, key) DO NOTHING RETURNING key"
FIND = """SELECT fingerprint, status, answer, created_at > now() - interval '2 minutes' AS recent FROM api_requests WHERE user_id = $1 AND key = $2"""
KEEP = "UPDATE api_requests SET status = $3, answer = $4 WHERE user_id = $1 AND key = $2"
GIVE_BACK = "DELETE FROM api_requests WHERE user_id = $1 AND key = $2 AND status IS NULL"
PRUNE = "DELETE FROM api_requests WHERE created_at < now() - interval '3 days'"


class Claim(NamedTuple):
    user_id: str
    key: str


class Answer(NamedTuple):
    status: int
    body: str


type Earlier = Answer | Literal["other_request", "still_running", "outcome_unknown"]


async def claim(db: Db, wanted: Claim, fingerprint: str) -> Earlier | None:
    if await db.query(CLAIM, [*wanted, fingerprint]):
        return None
    earlier = await maybe_one(db, FIND, [*wanted])
    if earlier is None:
        return "still_running"
    if earlier["fingerprint"] != fingerprint:
        return "other_request"
    if earlier["status"] is None:
        return "still_running" if earlier["recent"] else "outcome_unknown"
    return Answer(earlier["status"], earlier["answer"])


async def keep_answer(db: Db, claimed: Claim, answer: Answer) -> None:
    await db.query(KEEP, [*claimed, answer.status, answer.body])


async def give_back(db: Db, claimed: Claim) -> None:
    await db.query(GIVE_BACK, [*claimed])


async def prune_answers(db: Db) -> None:
    await db.query(PRUNE)
