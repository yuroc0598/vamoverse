from typing import Any

import httpx
import pytest

from app.api.web_session import web_cookie_name
from app.core import db as _db
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.accounts.service.sessions import create_session, session_for_token
from tests import world
from tests.api.people import HERE, refusal

CHANGES: list[dict[str, Any]] = [
    {"displayName": "Maya Z"},
    {"username": "maya_z"},
    {"email": "maya@elsewhere.test"},
    {"city": "Elsewhere"},
    {"notifyEmail": False},
    {"notifySms": False},
    {"notifyPush": False},
]


async def _page(person: dict) -> tuple[str, dict[str, str]]:
    made = await create_session(_db.db, person["userId"], "web")
    session = await session_for_token(_db.db, made["token"])
    assert session is not None
    return chat_boundary_of(session["id"]), {"cookie": f"{web_cookie_name()}={made['token']}", "origin": HERE}


async def _row(person: dict) -> dict:
    [row] = await _db.db.query("SELECT display_name, username, email, city, notify_email, notify_sms, notify_push FROM users WHERE id = $1", [person["userId"]])
    return row


@pytest.mark.parametrize("change", CHANGES, ids=lambda change: next(iter(change)))
async def test_a_page_of_another_sign_in_changes_nothing(api: httpx.AsyncClient, change: dict[str, Any]) -> None:
    maya, sam = await world.player("Maya Chen"), await world.player("Sam Okafor")
    maya_page, _ = await _page(maya)
    older_page, _ = await _page(sam)
    sam_page, sam_cookie = await _page(sam)
    before = [await _row(maya), await _row(sam)]
    for page in (maya_page, older_page):
        refused = await api.patch("/v1/me/account", headers={**sam_cookie, "X-Page-Session": page}, json=change)
        assert refusal(refused) == (401, "unauthorized", "session_changed"), refused.text[:200]
    assert [await _row(maya), await _row(sam)] == before
    done = await api.patch("/v1/me/account", headers={**sam_cookie, "X-Page-Session": sam_page}, json=change)
    assert done.status_code == 200, done.text[:200]
    assert await _row(maya) == before[0]
