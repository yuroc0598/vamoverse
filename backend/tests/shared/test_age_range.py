from __future__ import annotations

import app.shared.age_range
from tests.shared._codec import run_table

CALLS = {
    "ageRangeLabel": app.shared.age_range.age_range_label,
    "audienceForAgeRange": app.shared.age_range.audience_for_age_range,
}


def test_age_range_vectors():
    run_table(CALLS, "age_range")
