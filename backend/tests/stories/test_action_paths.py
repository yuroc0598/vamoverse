import httpx
import pytest

from app.core import db as _db
from app.domains.chat.service import message_details
from app.shared.wording import CHAT_UPDATE_ACTIONS

KINDS = ["payment_remind", "payment_sent", "payment_received", "dispute", "refund"]


async def test_static_fallbacks_are_plain_money() -> None:
    for kind in KINDS:
        if kind == "dispute":
            assert kind not in CHAT_UPDATE_ACTIONS
        else:
            assert CHAT_UPDATE_ACTIONS[kind]["path"] == "/money"


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("subject", [("booking", "bkg_frozen1"), ("registration", "reg_frozen1"), (None, None)])
async def test_resolver_returns_plain_money(api: httpx.AsyncClient, database: _db.Db, kind: str, subject: tuple) -> None:
    subject_type, subject_id = subject
    buttons = await message_details.resolve_update_buttons(_db.db, kind, subject_type, subject_id, "msg_frozen")
    action = buttons["action"] if isinstance(buttons, dict) else buttons.action
    path = (action.get("path") if isinstance(action, dict) else getattr(action, "path", None)) if action else None
    assert path == (None if kind == "dispute" else "/money"), f"{kind}/{subject_type}"
