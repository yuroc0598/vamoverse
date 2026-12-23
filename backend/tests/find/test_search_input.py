from pydantic import ValidationError

from app.commands.input_errors import invalid_input
from app.domains.find.inputs import FindSearchInput


def _error(body: dict) -> tuple:
    try:
        FindSearchInput.model_validate(body)
        return ("ok", None)
    except ValidationError as error:
        rendered = invalid_input(error, body)
        return (rendered.message, rendered.details)


def test_broken_number_reports_only_its_own_error() -> None:
    assert _error({"dateTo": "2027-01-05", "minPriceCents": 1.005}) == (
        "Check this field.",
        {"formErrors": [], "fieldErrors": {"minPriceCents": ["Check this field."]}, "field": "minPriceCents"},
    )
    assert _error({"dateFrom": "2026-03-04", "dateTo": "2027-01-07", "minPriceCents": 1.005, "maxPriceCents": 0}) == (
        "Check this field.",
        {"formErrors": [], "fieldErrors": {"minPriceCents": ["Check this field."]}, "field": "minPriceCents"},
    )


def test_too_many_days_reports_only_its_own_error() -> None:
    assert _error({"what": ["private"] * 7, "dateTo": "2027-01-05"}) == (
        "Check this field.",
        {"formErrors": [], "fieldErrors": {"what": ["Check this field."]}, "field": "what"},
    )


def test_valid_input_still_reports_range_errors() -> None:
    assert _error({"dateTo": "2027-01-05"}) == ("Send both dates or neither.", {"reason": "invalid_range", "field": "dateFrom"})
    assert _error({"dateFrom": "2026-03-04", "dateTo": "2027-01-07"}) == ("Pick up to 90 days.", {"reason": "invalid_range", "field": "dateTo"})
    assert _error({"maxPriceCents": -1, "minPriceCents": 1}) == (
        "Check this field.",
        {
            "formErrors": [],
            "fieldErrors": {"maxPriceCents": ["Check this field."], "minPriceCents": ["The lowest price is above the highest."]},
            "field": "maxPriceCents",
        },
    )


def test_string_days_reports_type_and_size_errors() -> None:
    assert _error({"days": "abcdefgh"}) == (
        "Check this field.",
        {"formErrors": [], "fieldErrors": {"days": ["Check this field.", "Check this field."]}, "field": "days"},
    )
    assert _error({"days": "abc"}) == (
        "Check this field.",
        {"formErrors": [], "fieldErrors": {"days": ["Check this field."]}, "field": "days"},
    )
