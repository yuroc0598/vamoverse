from typing import Any

import httpx
import pytest
from fastapi.dependencies.models import Dependant

from app.api.deps import SAME_PAGE, SAME_PAGE_IF_SENT
from app.commands.registry import COMMANDS
from app.core import db
from app.domains.accounts.service.accounts import load_actor
from app.domains.accounts.types import Actor
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.operations import OPERATIONS, REFUSED, Operation, all_routes

POLICY = (401, 403)


async def _changed(person: Actor, sql: str) -> Actor:
    await db.db.query(sql, [person["userId"]])
    actor = await load_actor(db.db, person["userId"])
    assert actor is not None
    return actor


async def _everyone() -> dict[str, Actor | None]:
    return {
        "nobody": None,
        "phone not verified": await _changed(await world.player("Uma"), "UPDATE users SET phone_verified_at = NULL WHERE id = $1"),
        "no password yet": await _changed(await world.player("Pia"), "UPDATE users SET password_set_at = NULL WHERE id = $1"),
        "no level yet": await _changed(await world.player("Lea"), "UPDATE players SET tier = NULL WHERE user_id = $1"),
        "player": await world.player(),
        "coach": await world.coach(),
    }


async def _now(api: httpx.AsyncClient, operation: Operation, actor: Actor | None) -> Any:
    path = operation.path.replace("{", "").replace("}", "")
    headers = {**(await on_the_phone(actor) if actor else {}), "Idempotency-Key": "a-key-for-this"}
    answer = await api.request(operation.method, path, headers=headers, json=None if operation.method in ("GET", "DELETE") else {})
    return refusal(answer) if answer.status_code in POLICY else None


@pytest.mark.parametrize("operation", OPERATIONS, ids=lambda operation: operation.name)
async def test_the_same_people_are_let_in(api: httpx.AsyncClient, operation: Operation) -> None:
    for who, actor in (await _everyone()).items():
        assert await _now(api, operation, actor) == REFUSED[operation.who].get(who), who


def _asks(dependant: Dependant) -> set[Any]:
    return {asked for part in dependant.dependencies for asked in ({part.call} | _asks(part))}


def test_the_page_a_request_comes_from_is_checked_as_before() -> None:
    checks = {"web-session": SAME_PAGE.dependency, "web-session-if-sent": SAME_PAGE_IF_SENT.dependency}
    routes = all_routes()
    for operation in OPERATIONS:
        if operation.command == "-":
            continue
        asks = _asks(routes[operation.name].dependant)
        found = {kind for kind, check in checks.items() if check in asks}
        command = COMMANDS[operation.command]
        assert found == {"web-session" if "qr" in command.tags else command.chat_boundary} - {None}, operation.name
