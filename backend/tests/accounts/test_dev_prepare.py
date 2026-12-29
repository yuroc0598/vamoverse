from app.core import db, ids
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sign_in import dev_prepare


async def _unverified(phone: str | None) -> str:
    user_id = ids.new_id("usr")
    await ensure_actor(db.db, {"id": user_id, "email": f"{user_id}@example.com", "name": "Case"})
    if phone is not None:
        await db.db.query("UPDATE users SET phone = $2 WHERE id = $1", [user_id, phone])
    return user_id


async def _phone(user_id: str) -> str | None:
    [row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [user_id])
    return row["phone"]


async def test_dev_prepare_keeps_free_phones_and_finds_ones_for_users_without(database: db.Db) -> None:
    keeper = await _unverified("+14150000001")
    await dev_prepare(db.db, keeper)
    assert await _phone(keeper) == "+14150000001"
    phoneless = await _unverified(None)
    await dev_prepare(db.db, phoneless)
    found = await _phone(phoneless)
    assert found is not None and found.startswith("+1") and len(found) == 12
