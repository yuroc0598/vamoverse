import secrets
from typing import Literal

from app.core.db import Db, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.devices.repo import devices as repo
from app.domains.devices.types import Device
from app.shared.wording import ERROR_REASONS


async def register_device(db: Db, user_id: str, token: str, environment: Literal["sandbox", "production"], session_id: str | None = None) -> str:
    async def write(t: Db) -> str:
        return await repo.upsert(t, new_id("dev"), user_id, token, environment, secrets.token_hex(16), session_id)

    if not session_id:
        return await write(db)
    async with tx() as t:
        if not await repo.live_session(t, session_id, user_id):
            raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_expired"})
        return await write(t)


async def registration_of(db: Db, user_id: str, token: str, session_id: str | None) -> str | None:
    if not session_id:
        return None
    return await repo.registration(db, token, user_id, session_id)


async def unregister_device(db: Db, user_id: str, token: str) -> bool:
    return await repo.delete_for_user(db, token, user_id)


async def devices_for(db: Db, user_id: str) -> list[Device]:
    return await repo.for_user(db, user_id)


async def forget_device(db: Db, token: str) -> None:
    await repo.delete_token(db, token)
