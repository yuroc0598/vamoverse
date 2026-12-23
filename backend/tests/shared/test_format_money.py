from __future__ import annotations

import app.shared.format_money
import app.shared.format_people
from tests.shared._codec import run_table

CALLS = {
    "formatMoney": app.shared.format_money.format_money,
    "priceLabel": app.shared.format_money.price_label,
    "cardWithFee": app.shared.format_money.card_with_fee,
    "notPaidAmount": app.shared.format_people.not_paid_amount,
    "notPaidTitle": app.shared.format_people.not_paid_title,
}


def test_format_money_vectors():
    run_table(CALLS, "format_money")
