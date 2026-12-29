import pytest

from app.core.errors import AppError
from app.domains.payments.service.payhow import _lenient_b64, _normalize_zelle_contact, choose_pay_method, pay_options_for, qr_kind_of


def test_pay_options_price_card_fee() -> None:
    assert pay_options_for(price_cents=0, methods=["card", "venmo"], takes_cards=True) == []
    [card, venmo] = pay_options_for(price_cents=9000, methods=["card", "venmo"], takes_cards=True)
    assert card["totalCents"] == 9000 + card["processingFeeCents"] and card["processingFeeCents"] > 0
    assert (venmo["method"], venmo["totalCents"], venmo["processingFeeCents"]) == ("venmo", 9000, 0)
    assert pay_options_for(price_cents=9000, methods=["card", "venmo"], takes_cards=False) == [
        {"method": "venmo", "priceCents": 9000, "processingFeeCents": 0, "totalCents": 9000, "cardTiming": None}
    ]


def test_choose_pay_method_branches() -> None:
    kw = {"price_cents": 9000, "methods": ["card", "venmo"], "takes_cards": True}
    assert choose_pay_method(None, price_cents=0, methods=["card"], takes_cards=True) == {"payMethod": None, "cardTiming": None}
    assert choose_pay_method("venmo", **kw)["payMethod"] == "venmo"
    assert choose_pay_method(None, credit_instead=True, **kw) == {"payMethod": None, "cardTiming": None}
    assert choose_pay_method(None, **{**kw, "methods": ["venmo"]}) == {"payMethod": "venmo", "cardTiming": None}
    with pytest.raises(AppError):
        choose_pay_method("card", **{**kw, "takes_cards": False})
    with pytest.raises(AppError):
        choose_pay_method("zelle", **kw)
    with pytest.raises(AppError):
        choose_pay_method(None, **kw)


def test_qr_kind_of() -> None:
    assert qr_kind_of("https://venmo.com/code?user_id=1") == "venmo"
    assert qr_kind_of("https://enroll.zellepay.com/qr-codes?data=x") == "zelle"
    assert qr_kind_of("https://example.com/x") is None
    assert qr_kind_of("not a url") is None


def test_lenient_b64_and_zelle_normalize() -> None:
    assert _lenient_b64("!!!not-base64!!!") == b""
    assert _normalize_zelle_contact("(415) 555-0100") == "+14155550100"
    assert _normalize_zelle_contact("Alex@Example.com") == "alex@example.com"
    with pytest.raises(AppError):
        _normalize_zelle_contact("not-an-email")
    with pytest.raises(AppError):
        _normalize_zelle_contact("a@b")
    with pytest.raises(AppError):
        _normalize_zelle_contact("+442071234567")
    assert qr_kind_of("http://[::1") is None


def test_choose_without_options_is_card_off() -> None:
    with pytest.raises(AppError) as error:
        choose_pay_method(None, price_cents=9000, methods=[], takes_cards=False)
    assert error.value.details["reason"] == "coach_cannot_take_cards"
