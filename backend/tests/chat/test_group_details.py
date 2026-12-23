from app.domains.chat.service.group_details import shown_description, shown_place, shown_time
from app.domains.chat.types import Facts, OwnDetails


def test_shown_prefers_own_text() -> None:
    own: OwnDetails = {"plan": None, "description": "Ours", "timeText": "Tue 4 PM", "placeName": "Park", "placeNote": "Gate"}
    facts: Facts = {"time": "Mon 4 PM", "place": {"name": "Club", "note": None}, "description": "Theirs"}
    assert shown_time(own, facts) == "Tue 4 PM"
    assert shown_place(own, facts) == {"name": "Park", "note": "Gate"}
    assert shown_description(own, facts) == "Ours"


def test_shown_falls_back_to_facts() -> None:
    own: OwnDetails = {"plan": None, "description": None, "timeText": None, "placeName": None, "placeNote": None}
    facts: Facts = {"time": "Mon 4 PM", "place": {"name": "Club", "note": None}, "description": "Theirs"}
    assert shown_time(own, facts) == "Mon 4 PM"
    assert shown_place(own, facts) == {"name": "Club", "note": None}
    assert shown_description(own, facts) == "Theirs"
    assert shown_time(None, facts) == "Mon 4 PM"
    assert shown_place(None, facts) == {"name": "Club", "note": None}
    assert shown_description(None, facts) == "Theirs"


def test_blank_description_clears_to_null() -> None:
    own: OwnDetails = {"plan": None, "description": "", "timeText": None, "placeName": None, "placeNote": None}
    facts: Facts = {"time": None, "place": None, "description": "Theirs"}
    assert shown_description(own, facts) is None
