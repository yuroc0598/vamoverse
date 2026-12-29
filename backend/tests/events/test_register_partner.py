from pydantic import ValidationError

from app.api.errors import wrong_input
from app.domains.events.signup_schemas import NewRegistration

BASE = {"optionId": "eop_x", "playerId": "ply_x", "photoConsent": True}


def field_of(partner):
    try:
        NewRegistration(**{**BASE, "partner": partner})
    except ValidationError as error:
        return wrong_input(error).body()["error"]["details"]["field"]
    return None


def test_bad_invite_code_reports_nested_field():
    assert field_of({"inviteCode": ""}) == "partner.PartnerInviteCode.inviteCode"
    assert field_of({"inviteCode": "x" * 33}) == "partner.PartnerInviteCode.inviteCode"
    assert field_of({"inviteCode": "", "lookingForPartner": 5}) == "partner.PartnerInviteCode.inviteCode"


def test_other_bad_partners_report_parent_field():
    for partner in ({}, {"inviteCode": 5}, {"inviteCode": None}, {"lookingForPartner": False}, {"lookingForPartner": 5}):
        assert field_of(partner) == "partner.PartnerInviteCode.inviteCode", partner
    for partner in ("x", 5, []):
        assert field_of(partner) == "", partner


def test_good_partners_keep_their_shape():
    assert NewRegistration(**{**BASE, "partner": {"inviteCode": "abc"}}).model_dump(by_alias=True)["partner"] == {"inviteCode": "abc"}
    assert NewRegistration(**{**BASE, "partner": {"lookingForPartner": True}}).model_dump(by_alias=True)["partner"] == {"lookingForPartner": True}
    assert NewRegistration(**BASE).model_dump(by_alias=True).get("partner") is None
