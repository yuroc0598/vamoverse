from app.core.ids import new_id
from app.domains.accounts.service.accounts import ensure_actor, get_account


async def test_get_account_without_phone(database):
    actor = await ensure_actor(database, {"id": new_id("usr"), "email": "nophone@example.com", "name": "No Phone"})
    row = await get_account(database, actor["userId"])
    assert row["phone"] is None
    assert row["phoneText"] is None
    assert row["emailNotifications"] == {"available": True, "on": row["notifyEmail"], "hint": None}
