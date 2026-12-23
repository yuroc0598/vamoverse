from __future__ import annotations

import app.shared.order_status_label
from tests.shared._codec import run_table

CALLS = {
    "openClaimLabel": app.shared.order_status_label.open_claim_label,
}


def test_order_status_label_vectors():
    run_table(CALLS, "order_status_label")
