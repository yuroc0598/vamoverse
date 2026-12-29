from pydantic import ValidationError

from app.api.errors import wrong_input
from app.domains.find.schemas import FindQuery


def _error(body: dict) -> tuple:
    try:
        FindQuery.model_validate(body)
        return ("ok", None)
    except ValidationError as error:
        rendered = wrong_input(error).body()["error"]
        return (rendered["message"], rendered["details"])


def test_broken_number_reports_only_its_own_error() -> None:
    message, details = _error({"dateTo": "2027-01-05", "minPriceCents": 1.005})
    assert message == "Check this field."
    assert details["field"] == "minPriceCents"
    assert [field["path"] for field in details["fields"]] == ["minPriceCents", "minPriceCents"]
    message, details = _error({"dateFrom": "2026-03-04", "dateTo": "2027-01-07", "minPriceCents": 1.005, "maxPriceCents": 0})
    assert message == "Check this field."
    assert details["field"] == "minPriceCents"


def test_too_many_days_reports_only_its_own_error() -> None:
    message, details = _error({"what": ["private"] * 7, "dateTo": "2027-01-05"})
    assert message == "Send at most 6."
    assert details["field"] == "what"


def test_valid_input_still_reports_range_errors() -> None:
    message, details = _error({"dateTo": "2027-01-05"})
    assert message == "Send both dates or neither."
    assert details.get("reason") == "invalid_range"
    message, details = _error({"dateFrom": "2026-03-04", "dateTo": "2027-01-07"})
    assert message == "Pick up to 90 days."
    assert details.get("reason") == "invalid_range"
    message, details = _error({"maxPriceCents": 0, "minPriceCents": 1})
    assert message == "The lowest price is above the highest."
    assert details.get("reason") == "invalid_range"


def test_string_days_reports_type_and_size_errors() -> None:
    message, details = _error({"days": "abcdefgh"})
    assert message == "Check this field."
    assert details["field"] == "days"
