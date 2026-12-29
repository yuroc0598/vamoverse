from app.domains.bookings.service.invite_texts import confirm_all_totals
from app.shared.fees import processing_fee_cents


def test_card_fee_per_session() -> None:
    fee = processing_fee_cents(6000)
    assert fee > 0
    assert confirm_all_totals([6000, 6000], "card") == {
        "subtotalCents": 12000,
        "feeCents": 2 * fee,
        "totalCents": 12000 + 2 * fee,
        "even": True,
        "unitCents": 6000 + fee,
    }


def test_no_fee_for_non_card() -> None:
    assert confirm_all_totals([6000, 6000], "venmo") == {
        "subtotalCents": 12000,
        "feeCents": 0,
        "totalCents": 12000,
        "even": True,
        "unitCents": 6000,
    }
    out = confirm_all_totals([6000, 6000], None)
    assert (out["feeCents"], out["totalCents"]) == (0, 12000)


def test_uneven_series_leaves_unit_null() -> None:
    out = confirm_all_totals([6000, 4500], "card")
    assert (out["subtotalCents"], out["even"], out["unitCents"]) == (10500, False, None)
    assert out["totalCents"] == 10500 + out["feeCents"]
