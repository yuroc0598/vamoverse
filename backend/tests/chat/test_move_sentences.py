from datetime import datetime
from zoneinfo import ZoneInfo

from app.domains.chat.service.moves import _short_title, _tail
from app.domains.chat.service.moves_answers import _items, _possessor

TZ = "America/Los_Angeles"


def _at(day: int, hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 12, day, hour, minute, tzinfo=ZoneInfo(TZ))


def _date(old_start, old_end, new_start, new_end, new_place=None, old_place=None):
    return {
        "oldStartsAt": old_start,
        "oldEndsAt": old_end,
        "newStartsAt": new_start,
        "newEndsAt": new_end,
        "newPlace": new_place,
        "oldPlace": old_place,
        "newCourtId": None,
        "oldCourtId": None,
    }


def test_other_time_same_day() -> None:
    tail = _tail(_date(_at(8, 16), _at(8, 17, 30), _at(8, 18), _at(8, 19, 30)), [], TZ, {}, None)
    assert tail == "from 4–5:30 PM to 6–7:30 PM on Tue, Dec 8"


def test_other_day() -> None:
    tail = _tail(_date(_at(8, 16), _at(8, 17, 30), _at(9, 16), _at(9, 17, 30)), [], TZ, {}, None)
    assert tail == "from Tue, Dec 8 · 4–5:30 PM to Wed, Dec 9 · 4–5:30 PM"


def test_place_as_well() -> None:
    tail = _tail(_date(_at(8, 16), _at(8, 17, 30), _at(9, 16), _at(9, 17, 30), "Court 4"), [], TZ, {}, None)
    assert tail == "from Tue, Dec 8 · 4–5:30 PM to Wed, Dec 9 · 4–5:30 PM at Court 4"


def test_only_the_place() -> None:
    tail = _tail(_date(_at(8, 16), _at(8, 17, 30), _at(8, 16), _at(8, 17, 30), "Court 4"), [], TZ, {}, None)
    assert tail == "to Court 4"


def test_several_dates() -> None:
    first = _date(_at(8, 16), _at(8, 17, 30), _at(8, 18), _at(8, 19, 30))
    rest = [
        _date(_at(10, 16), _at(10, 17, 30), _at(10, 18), _at(10, 19, 30)),
        _date(_at(15, 16), _at(15, 17, 30), _at(15, 18), _at(15, 19, 30)),
    ]
    assert _tail(first, rest, TZ, {}, None) == "from 4–5:30 PM to 6–7:30 PM on Tue, Dec 8 and make the same change on Thu, Dec 10 and Tue, Dec 15"


def test_short_title_strips_age_band() -> None:
    assert _short_title("Junior Development (10–14)") == "Junior Development"
    assert _short_title("Movers") == "Movers"


def test_possessor_forms() -> None:
    assert _possessor(["Noah"]) == "Noah’s"
    assert _possessor(["Leo", "Noah"]) == "Leo and Noah’s"
    assert _possessor(["A", "B", "C"]) == "A, B and C’s"


def test_own_lesson_split_perspective() -> None:
    players = {"ply_1": {"name": "Maya", "userId": "usr_1"}}
    item, item_self, kids = _items(players, [{"playerId": "ply_1", "familyUserId": "usr_1"}], "usr_1", "private lesson", False)
    assert (item, item_self, kids) == ("Maya’s private lesson", "your private lesson", [("Maya", "ply_1")])
    item, item_self, kids = _items(players, [{"playerId": "ply_1", "familyUserId": "usr_1"}], "usr_1", "private lesson", False, True)
    assert (item, item_self, kids) == ("the private lesson", "your private lesson", [("Maya", "ply_1")])


def test_title_only_for_class_chats() -> None:
    item, item_self, kids = _items({}, [], "usr_x", "Junior Development (10–14)", True)
    assert (item, item_self, kids) == ("Junior Development (10–14)", "Junior Development (10–14)", [])
