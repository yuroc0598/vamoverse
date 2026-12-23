import pytest

from app.core.errors import AppError
from app.domains.coaches.service.profile import slugify
from app.domains.progress.service.progress import focus_view, refuse_match_plan


def test_focus_view():
    assert focus_view([]) == {"skills": [], "text": None}
    assert focus_view(["serve", "forehand"]) == {"skills": ["serve", "forehand"], "text": "Serve, Forehand"}


def test_refuse_match_plan():
    refuse_match_plan("camp", ["day"])
    refuse_match_plan("match", [])
    refuse_match_plan("match", None)
    with pytest.raises(AppError) as error:
        refuse_match_plan("match", ["day"])
    assert error.value.code == "bad_request" and error.value.reason == "match_no_plan"


def test_slugify():
    assert slugify("Alex Rivera") == "alex-rivera"
    assert slugify("Zoë Müller") == "zoe-muller"
    assert slugify("Al") == "pro-al"
    assert slugify("!!!") == "pro-coach"


def test_certification_name_array_reports_type_and_size_errors() -> None:
    from pydantic import ValidationError

    from app.commands.input_errors import invalid_input
    from app.domains.coaches.inputs import CertificationInput

    def fields(body: dict) -> dict:
        try:
            CertificationInput.model_validate(body)
            return {}
        except ValidationError as error:
            return invalid_input(error, body).details["fieldErrors"]

    assert fields({"name": [], "yearEarned": 2020}) == {"name": ["Check this field.", "Enter the certification name"]}
    assert fields({"name": ["x"] * 81, "yearEarned": 2020}) == {"name": ["Check this field.", "Check this field."]}
    assert fields({"name": ["a"], "yearEarned": 2020}) == {"name": ["Check this field."]}


def test_lower_first_matches_char_at() -> None:
    from app.domains.coaches.service.todo import _lower_first

    assert _lower_first("Abc") == "abc"
    assert _lower_first("") == ""
    assert _lower_first("Þbc") == "þbc"
    assert [_lower_first(chr(0x1D538) + "bc")] == ["\ud835\udd38bc"]
