from __future__ import annotations

import app.shared.pay_scope
from tests.shared._codec import run_table

CALLS = {
    "validPayScope": app.shared.pay_scope.valid_pay_scope,
}


def test_pay_scope_vectors():
    run_table(CALLS, "pay_scope")
