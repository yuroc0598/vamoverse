import re
import secrets
import unicodedata

from app.core.db import Db
from app.core.errors import fail, is_unique_violation
from app.core.text import fill
from app.domains.accounts.repo import usernames as repo
from app.shared.wording import USERNAME_COPY

_RESERVED = re.compile(r"\A(admin|support|staff|official|moderator|system|deleted)")


def _reserved(name: str) -> bool:
    lowered = name.lower()
    return "vamo" in lowered or _RESERVED.match(lowered) is not None or lowered in ("help", "security")


def _stem(name: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9]", "", unicodedata.normalize("NFKD", name)).lower()[:14]
    if _reserved(clean):
        return "player"
    return clean if len(clean) >= 3 else f"{clean}player"[:14]


def _candidate(base: str, i: int) -> str:
    low = 10 if i < 3 else 100 if i < 6 else 1000
    return f"{base}{secrets.randbelow(low * 9) + low}"


async def suggest_username(db: Db, name: str, user_id: str) -> str:
    base = _stem(name)
    candidates = [base, *(_candidate(base, i) for i in range(9))]
    taken = {row["name"] for row in await db.query(repo.SUGGEST_TAKEN, [candidates, user_id])}
    for candidate in candidates:
        if candidate not in taken:
            return candidate
    return f"{base}{secrets.randbelow(900000) + 100000}"


async def _take(t: Db, user_id: str, username: str) -> bool:
    await t.query(repo.SAVEPOINT_TAKE)
    try:
        done = len(await t.query(repo.TAKE_SQL, [user_id, username])) > 0
        await t.query(repo.RELEASE_TAKE)
        return done
    except Exception as error:
        if not is_unique_violation(error):
            raise
        await t.query(repo.ROLLBACK_TAKE)
        return False


async def set_username(db: Db, user_id: str, username: str) -> None:
    if _reserved(username):
        raise fail.bad_request(USERNAME_COPY["reserved"], {"reason": "username_reserved", "field": "username"})
    if not await _take(db, user_id, username):
        raise fail.conflict(fill(USERNAME_COPY["taken"], username=username), {"reason": "username_taken", "field": "username"})


async def claim_username(db: Db, user_id: str, name: str) -> None:
    for _ in range(5):
        if await _take(db, user_id, await suggest_username(db, name, user_id)):
            return
    raise fail.conflict(fill(USERNAME_COPY["taken"], username=name), {"reason": "username_taken", "field": "username"})
