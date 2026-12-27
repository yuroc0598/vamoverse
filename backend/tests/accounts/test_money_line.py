from app.domains.accounts.money_line import money_line


def test_money_line() -> None:
    assert money_line(owed_cents=100500, pay_cents=7000) == "$1,005 to receive"
    assert money_line(owed_cents=None, pay_cents=7000) == "$70 to pay"
    assert money_line(owed_cents=0, pay_cents=7000) == "$70 to pay"
    assert money_line(owed_cents=None, pay_cents=0) is None
    assert money_line(owed_cents=0, pay_cents=0) is None
