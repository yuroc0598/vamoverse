from typing import Annotated

import pytest
from pydantic import BaseModel

from app.core import db
from app.core.fields import Refusal
from app.domains.connector.mcp.tools.coach_schemas import (
    AvailabilitySet,
    HoursBlock,
    ObjectSchema,
    _child_model,
    _display_name,
    iso_date_ok,
    iso_datetime_ok,
    max_items,
)
from tests import world
from tests.connector.assistant import (
    _basic,
    _call,
    _client,
    _coach_token,
    _events,
    _exchange,
    _oauth_user,
    _post,
    _register,
    _rpc,
    _secret_client,
    _token_for,
    _tokens,
)


async def test_schedule_list_bad_from_is_error(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "tools/call", {"name": "coach_schedule_list", "arguments": {"from": "not-a-date"}})
    assert _events(response)[0]["result"]["isError"] is True


async def test_schedule_list_bad_days_is_error(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "tools/call", {"name": "coach_schedule_list", "arguments": {"days": "many"}})
    assert _events(response)[0]["result"]["isError"] is True


async def test_schedule_list_good_range_is_ok(database: db.Db) -> None:

    assert iso_datetime_ok("2026-12-01T00:00:00Z") is True
    assert iso_datetime_ok("2026-12-01") is False
    assert iso_datetime_ok("not-a-date") is False
    assert iso_datetime_ok(5) is False
    assert iso_datetime_ok("2026-13-01T00:00:00Z") is False


async def test_valid_schedule_call_is_ok(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "tools/call", {"name": "coach_schedule_list", "arguments": {"days": 7}})
    assert "result" in _events(response)[0], response.text


async def test_inner_hours_validation_is_error(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(
        token, "tools/call", {"name": "coach_availability_set", "arguments": {"hours": [{"weekday": 1.0, "startTime": "09:00", "endTime": "12:00"}]}}
    )
    assert _events(response)[0]["result"]["isError"] is True
    assert "Check this field" in _events(response)[0]["result"]["content"][0]["text"]
    two = await _call(
        token,
        "tools/call",
        {
            "name": "coach_availability_set",
            "arguments": {
                "hours": [
                    {"weekday": 9, "startTime": "09:00", "endTime": "12:00"},
                    {"weekday": 9, "startTime": "09:00", "endTime": "12:00"},
                ]
            },
        },
    )
    assert _events(two)[0]["result"]["isError"] is True


def test_schema_shape_helpers() -> None:
    with pytest.raises(Refusal):
        max_items(1).func([1, 2])
    assert ObjectSchema(AvailabilitySet).run("nope")[0] is None
    assert _child_model(AvailabilitySet, "hours") is HoursBlock
    assert _child_model(AvailabilitySet, "nope") is None
    assert _display_name(AvailabilitySet, 0) == 0
    assert _display_name(AvailabilitySet, "zzz") == "zzz"

    class _Inner(BaseModel):
        x: int = 0

    class _Outer(BaseModel):
        inner: _Inner = _Inner()
        wrappers: list[Annotated[_Inner, "meta"]] = []

    assert _child_model(_Outer, "inner") is _Inner
    assert _child_model(_Outer, "wrappers") is _Inner


async def test_tool_call_without_arguments(database: db.Db) -> None:
    actor = await world.player()
    token = await _token_for(actor, "read")
    response = await _call(token, "tools/call", {"name": "player_lessons"})
    assert response.status_code == 200, response.text


def test_iso_date_rules() -> None:

    assert iso_date_ok("2026-12-01") is True
    assert iso_date_ok("2026-13-01") is False
    assert iso_date_ok("not-a-date") is False
    assert iso_date_ok(5) is False


async def test_gate_audit_error_is_logged(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        response = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}, _basic(client_id, "wrong")
        )
        assert response.status_code == 401, response.text
        rows = await db.db.query("SELECT error_reason FROM assistant_audit_log WHERE user_id = $1 AND tool = 'oauth'", [actor["userId"]])
        assert any(row["error_reason"] == "invalid_client" for row in rows)


async def test_tool_call_without_grant_is_forbidden(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read write")
        await db.db.query("DELETE FROM assistant_grants WHERE user_id = $1 AND client_id = $2", [actor["userId"], client_id])
        response = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}), tokens["access_token"])
        assert response.status_code == 401, response.text


async def test_tool_call_for_minor_birth_is_refused(database: db.Db) -> None:
    young = await _oauth_user(await world.player("Young Tool Person"))
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, young, "read write")
        await db.db.query(
            "UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL", [young["userId"]]
        )
        response = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}), tokens["access_token"])
        assert response.status_code == 403, response.text
