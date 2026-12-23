from __future__ import annotations

import app.shared.holidays
from tests.shared._codec import run_table

CALLS = {
    "holidayOn": app.shared.holidays.holiday_on,
}


def test_holidays_vectors():
    run_table(CALLS, "holidays")
