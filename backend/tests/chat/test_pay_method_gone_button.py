from app.core import db
from app.domains.chat.service.message_details import resolve_update_buttons


async def test_pay_method_gone_button(database: db.Db) -> None:
    found = await resolve_update_buttons(db.db, "pay_method_gone", "registration", "reg_gone1", "msg_gone1")
    assert found["action"] == {"label": "View payment", "path": "/money"}
    assert found["secondAction"] is None
