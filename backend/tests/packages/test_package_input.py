import pytest
from pydantic import TypeAdapter, ValidationError

from app.api.errors import wrong_input
from app.domains.packages.schemas import NewPackage

adapter = TypeAdapter(NewPackage)


def _details(body: dict) -> dict:
    try:
        adapter.validate_python(body)
    except ValidationError as error:
        return wrong_input(error).body()["error"]["details"]
    raise AssertionError(f"expected {body} to fail")


def test_valid_sorts_kinds_and_trims() -> None:
    out = adapter.validate_python({"name": "  Ten pack ", "credits": 10, "priceCents": 80000, "kinds": ["hitting", "private"], "durationMinutes": 60})
    assert out.name == "Ten pack"
    assert out.kinds == ["private", "hitting"]
    assert out.valid_days is None
    assert out.active is True


def test_private_length_required() -> None:
    details = _details({"name": "Pack", "credits": 5, "priceCents": 80000, "kinds": ["private"]})
    assert [(field["message"], field["path"]) for field in details["fields"]] == [("Enter the private lesson length.", "")]
    mixed = _details({"name": "Pack", "credits": 5, "priceCents": 80000, "kinds": ["group", "hitting"]})
    assert [(field["message"], field["path"]) for field in mixed["fields"]] == [("Enter the lesson length.", "")]


def test_group_only_drops_length() -> None:
    out = adapter.validate_python({"name": "Camp", "credits": 5, "priceCents": 80000, "kinds": ["group"], "durationMinutes": 90})
    assert out.duration_minutes is None
    assert out.kinds == ["group"]


def test_kind_rules() -> None:
    assert _details({"name": "Pack", "credits": 5, "priceCents": 80000, "kinds": [], "durationMinutes": 60})["fields"][0]["message"] == (
        "Select at least one lesson type."
    )
    assert _details({"name": "Pack", "credits": 5, "priceCents": 80000, "kinds": ["group", "group"], "durationMinutes": 60})["fields"][0]["message"] == (
        "Pick each lesson type once."
    )


def test_bounds() -> None:
    with pytest.raises(ValidationError):
        adapter.validate_python({"name": "", "credits": 5, "priceCents": 80000, "kinds": ["group"]})
    with pytest.raises(ValidationError):
        adapter.validate_python({"name": "Pack", "credits": 0, "priceCents": 80000, "kinds": ["group"]})
    with pytest.raises(ValidationError):
        adapter.validate_python({"name": "Pack", "credits": 5, "priceCents": 50, "kinds": ["group"]})
