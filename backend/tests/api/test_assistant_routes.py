import json
import re

from app.api.caller import Caller
from app.api.inside import OwnApi
from app.domains.assistant.service.tools import OPERATIONS, build_tools
from app.main import app

API = OwnApi(app, Caller())
NAME = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
PLAYER = {"providerId": None}
COACH = {"providerId": "prv_x"}


def test_every_offered_operation_exists_once() -> None:
    assert len(OPERATIONS) == len(set(OPERATIONS))
    assert [name for name in OPERATIONS if API.operation(name) is None] == []


def test_every_tool_is_complete_in_itself() -> None:
    built = build_tools(COACH, API)  # type: ignore[arg-type]
    for tool in built["tools"]:
        shape = tool["input_schema"]
        changes = built["byName"][tool["name"]]["mutates"]
        assert NAME.match(tool["name"]) and tool["description"], tool["name"]
        assert "#/components" not in json.dumps(shape), tool["name"]
        assert set(shape["required"]) <= set(shape["properties"]), tool["name"]
        assert ("summary" in shape["required"]) == changes, tool["name"]
        assert not {"Idempotency-Key", "X-Page-Session", "X-Link-Token"} & set(shape["properties"]), tool["name"]


def test_only_what_changes_something_waits_for_a_yes() -> None:
    changes = {name: operation.changes for name in OPERATIONS if (operation := API.operation(name))}
    assert (changes["getBooking"], changes["cancelBooking"], changes["searchClients"], changes["quoteOrder"]) == (False, True, False, False)


def test_players_are_not_offered_what_only_coaches_may_do() -> None:
    players = {tool["name"] for tool in build_tools(PLAYER, API)["tools"]}  # type: ignore[arg-type]
    coaches = {tool["name"] for tool in build_tools(COACH, API)["tools"]}  # type: ignore[arg-type]
    assert {"listThreads", "getBooking"} <= players
    assert "searchClients" in coaches - players
