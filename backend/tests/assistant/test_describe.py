from app.api.caller import Caller
from app.api.inside import OwnApi
from app.core import db
from app.domains.assistant.service.describe import _show, describe_action
from app.main import app
from tests import world


def test_show_matches_javascript_string() -> None:
    assert _show(None) == "null"
    assert _show(True) == "true"
    assert _show(False) == "false"
    assert _show(12) == "12"
    assert _show(1.5) == "1.5"
    assert _show("x") == "x"
    assert _show(["a", None, True]) == "a,null,true"
    assert _show({"a": 1}) == "[object Object]"


async def test_describe_action_skips_unknown_keys(database: db.Db) -> None:
    api = OwnApi(app, Caller(actor=await world.coach()))
    assert await describe_action(api, "orderCourts", {"courtIds": ["a"], "note": True}) == "Send every court id once, in the new order"


async def test_describe_action_says_whose_lesson(database: db.Db) -> None:
    player = await world.player("Sam Lee")
    api = OwnApi(app, Caller(actor=player))
    said = await describe_action(api, "createBooking", {"playerId": player["playerId"], "sessionId": "ses_nothing"})
    assert said.split(": ", 1)[1] == "Sam Lee · sessionId not found"
