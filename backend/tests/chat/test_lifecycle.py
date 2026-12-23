from app.core import settings
from app.domains.chat.service.adult_group_lifecycle import admission_budget_ms, busy, deletion_budget_ms, is_rolled_back


def test_budgets_default_without_env() -> None:
    settings.override({})
    assert admission_budget_ms() == 5000
    assert deletion_budget_ms() == 15000


def test_budgets_follow_env() -> None:
    settings.override({"ADULT_GROUP_ADMISSION_BUDGET_MS": "700", "ADULT_GROUP_DELETION_BUDGET_MS": "900"})
    try:
        assert admission_budget_ms() == 700
        assert deletion_budget_ms() == 900
    finally:
        settings.override(None)


def test_budgets_ignore_zero_and_garbage() -> None:
    settings.override({"ADULT_GROUP_ADMISSION_BUDGET_MS": "0", "ADULT_GROUP_DELETION_BUDGET_MS": "nope"})
    try:
        assert admission_budget_ms() == 5000
        assert deletion_budget_ms() == 15000
    finally:
        settings.override(None)


def test_busy_shape() -> None:
    error = busy("adult_groups_busy")
    assert error.code == "unavailable"
    assert error.message == "This is taking longer than usual. Nothing was changed. Please try again in a moment."
    assert error.details == {"reason": "adult_groups_busy"}


def test_rolled_back_codes() -> None:
    assert is_rolled_back({"code": "40P01"})
    assert is_rolled_back({"code": "40001"})
    assert not is_rolled_back({"code": "55P03"})
    assert not is_rolled_back(None)
