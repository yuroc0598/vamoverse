from __future__ import annotations

import app.shared.fees
from tests.shared._codec import run_table

CALLS = {
    "processingFeeCents": app.shared.fees.processing_fee_cents,
    "cardFeeNow": app.shared.fees.card_fee_now,
    "cardQuote": app.shared.fees.card_quote,
    "processingFeeSql": app.shared.fees.processing_fee_sql,
}


def test_fees_vectors():
    run_table(CALLS, "fees")
