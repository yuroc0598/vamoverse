from uuid import uuid4

import pytest

import app.domains.accounts.service.usernames as usernames
from app.core import db as _db
from app.core.db import tx
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.usernames import _stem, set_username, suggest_username


async def _take_username(user_id: str, username: str) -> None:
    async with tx() as t:
        await set_username(t, user_id, username)


async def _person(name: str) -> dict:

    return await ensure_actor(_db.db, {"id": f"usr_{uuid4().hex[:12]}", "email": f"{uuid4().hex[:8]}@example.com", "name": name})


async def test_username_suggestions_skip_taken_names(database) -> None:
    owner = await _person("Sam Lee")
    await _take_username(owner["userId"], "samlee")
    other = await _person("Sam Lee")
    assert await suggest_username(_db.db, "Sam Lee", other["userId"]) != "samlee"


async def test_username_falls_back_when_every_candidate_is_taken(database, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(usernames.secrets, "randbelow", lambda low: 0)
    base = _stem("Sam Lee")
    for taken in (base, f"{base}10", f"{base}100", f"{base}1000"):
        holder = await _person(f"Holder {taken}")
        await _take_username(holder["userId"], taken)
    other = await _person("Sam Lee")
    fallback = await suggest_username(_db.db, "Sam Lee", other["userId"])
    assert fallback.startswith(base)
    assert fallback not in {base, f"{base}10", f"{base}100", f"{base}1000"}


async def test_username_taken_and_reserved(database) -> None:
    owner = await _person("Sam Lee")
    await _take_username(owner["userId"], "samlee")
    other = await _person("Sam Lee")
    with pytest.raises(Exception, match=r"(?i)taken|in use"):
        await _take_username(other["userId"], "samlee")
    with pytest.raises(Exception, match="available"):
        await _take_username(other["userId"], "help")
