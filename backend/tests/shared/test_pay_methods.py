from __future__ import annotations

import app.shared.pay_methods
from tests.shared._codec import keywords, run_table

CALLS = {
    "collectionOf": keywords(app.shared.pay_methods.collection_of),
}


def test_pay_methods_vectors():
    run_table(CALLS, "pay_methods")
