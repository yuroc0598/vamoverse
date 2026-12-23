from pydantic import ValidationError

from app.commands.input_errors import invalid_input
from app.domains.events.inputs.register import EventRegister

BASE = {"eventId": "evt_x", "photoConsent": True}


def field_of(partner):
    try:
        EventRegister(**{**BASE, "partner": partner})
    except ValidationError as error:
        return invalid_input(error, {**BASE, "partner": partner}).details["field"]
    return None


def test_bad_invite_code_reports_nested_field():
    assert field_of({"inviteCode": ""}) == "partner.inviteCode"
    assert field_of({"inviteCode": "x" * 33}) == "partner.inviteCode"
    assert field_of({"inviteCode": "", "lookingForPartner": 5}) == "partner.inviteCode"


def test_other_bad_partners_report_parent_field():
    for partner in ({}, {"inviteCode": 5}, {"inviteCode": None}, {"lookingForPartner": False}, {"lookingForPartner": 5}, "x", 5, []):
        assert field_of(partner) == "partner", partner


def test_good_partners_keep_their_shape():
    assert EventRegister(**{**BASE, "partner": {"inviteCode": "abc"}}).plain()["partner"] == {"inviteCode": "abc"}
    assert EventRegister(**{**BASE, "partner": {"lookingForPartner": True}}).plain()["partner"] == {"lookingForPartner": True}
    assert EventRegister(**BASE).plain().get("partner") is None
