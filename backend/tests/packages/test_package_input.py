import pytest
from pydantic import TypeAdapter, ValidationError

from app.commands.input_errors import issues_of
from app.domains.packages.inputs import PackageInput

adapter = TypeAdapter(PackageInput)


def _issues(body: dict) -> list:
    try:
        adapter.validate_python(body)
    except ValidationError as error:
        return issues_of(error, body)
    raise AssertionError(f"expected {body} to fail")


def test_valid_sorts_kinds_and_trims() -> None:
    out = adapter.validate_python({"name": "  Ten pack ", "credits": 10, "priceCents": 80000, "kinds": ["hitting", "private"], "durationMinutes": 60})
    assert out.name == "Ten pack"
    assert out.kinds == ["private", "hitting"]
    assert out.valid_days is None
    assert out.active is True


def test_private_length_required() -> None:
    issues = _issues({"name": "Pack", "credits": 5, "priceCents": 80000, "kinds": ["private"]})
    assert [(i.message, i.path) for i in issues] == [("Enter the private lesson length.", ("durationMinutes",))]
    mixed = _issues({"name": "Pack", "credits": 5, "priceCents": 80000, "kinds": ["group", "hitting"]})
    assert [(i.message, i.path) for i in mixed] == [("Enter the lesson length.", ("durationMinutes",))]


def test_group_only_drops_length() -> None:
    out = adapter.validate_python({"name": "Camp", "credits": 5, "priceCents": 80000, "kinds": ["group"], "durationMinutes": 90})
    assert out.duration_minutes is None
    assert out.kinds == ["group"]


def test_kind_rules() -> None:
    assert _issues({"name": "Pack", "credits": 5, "priceCents": 80000, "kinds": [], "durationMinutes": 60})[0].message == ("Select at least one lesson type.")
    assert _issues({"name": "Pack", "credits": 5, "priceCents": 80000, "kinds": ["group", "group"], "durationMinutes": 60})[0].message == (
        "Pick each lesson type once."
    )


def test_bounds() -> None:
    with pytest.raises(ValidationError):
        adapter.validate_python({"name": "", "credits": 5, "priceCents": 80000, "kinds": ["group"]})
    with pytest.raises(ValidationError):
        adapter.validate_python({"name": "Pack", "credits": 0, "priceCents": 80000, "kinds": ["group"]})
    with pytest.raises(ValidationError):
        adapter.validate_python({"name": "Pack", "credits": 5, "priceCents": 50, "kinds": ["group"]})
