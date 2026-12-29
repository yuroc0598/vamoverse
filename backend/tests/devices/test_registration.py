import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.accounts.service.sessions import create_session, revoke_session
from app.domains.devices.repo import devices as repo
from app.domains.devices.service.devices import register_device, registration_of
from tests import world


async def _session_id(user_id: str) -> tuple[str, str]:
    session = await create_session(db.db, user_id, "app", ttl_seconds=3600)
    [row] = await db.db.query("SELECT id FROM auth_sessions WHERE user_id = $1", [user_id])
    return row["id"], session["token"]


async def test_push_registration_is_bound_to_its_session(database: db.Db) -> None:
    player = await world.player()
    session_id, token = await _session_id(player["userId"])
    registration = await register_device(db.db, player["userId"], "cc" * 32, "sandbox", session_id)
    assert registration != ""
    assert await registration_of(db.db, player["userId"], "cc" * 32, session_id) == registration
    assert await registration_of(db.db, player["userId"], "cc" * 32, None) is None
    assert await registration_of(db.db, player["userId"], "cc" * 32, "ses_" + "0" * 32) is None
    assert await repo.registration(db.db, "cc" * 32, player["userId"], session_id) == registration
    assert await register_device(db.db, player["userId"], "dd" * 32, "sandbox", None) != ""
    await revoke_session(db.db, token)
    with pytest.raises(AppError) as failed:
        await register_device(db.db, player["userId"], "cc" * 32, "sandbox", session_id)
    assert failed.value.code == "unauthorized"
