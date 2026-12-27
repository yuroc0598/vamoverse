from app.shared.format import format_money


def money_line(*, owed_cents: int | None, pay_cents: int) -> str | None:
    if owed_cents and owed_cents > 0:
        return f"{format_money(owed_cents)} to receive"
    if pay_cents > 0:
        return f"{format_money(pay_cents)} to pay"
    return None
