from __future__ import annotations

import app.core.numbers
from tests.shared._codec import run_table

CALLS = {
    "roundHalfUp": app.core.numbers.round_half_up,
    "toFixed": app.core.numbers.to_fixed,
    "toText": app.core.numbers.to_text,
    "parseNumber": app.core.numbers.parse_number,
}


def test_numbers_vectors():
    run_table(CALLS, "numbers")
