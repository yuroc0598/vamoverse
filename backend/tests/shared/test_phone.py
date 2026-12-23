from __future__ import annotations

import app.shared.phone
from tests.shared._codec import run_table

CALLS = {
    "formatPhone": app.shared.phone.format_phone,
    "toNorthAmericanPhone": app.shared.phone.to_north_american_phone,
}


def test_phone_vectors():
    run_table(CALLS, "phone")
