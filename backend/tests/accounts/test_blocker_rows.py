from app.domains.accounts.service.delete_rows import booking_title, reg_title, settle_detail


def _booking(**over: object) -> dict:
    row: dict = {
        "kind": "private",
        "title": "Clinic",
        "playerName": "Leo Payer",
        "junior": True,
        "amountCents": 6000,
        "dueCents": 6000,
        "sentCents": 0,
        "paymentStatus": "due",
        "sentMethod": None,
        "sentAt": None,
        "coachName": "Alex Rivera",
    }
    row.update(over)
    return row


def test_blocker_titles() -> None:
    assert booking_title(_booking(), True) == "Alex · Leo’s private lesson"
    assert booking_title(_booking(junior=False, playerName="Pam Payer"), True) == "Alex · private lesson"
    assert booking_title(_booking(), False) == "Leo · private lesson"
    assert booking_title(_booking(kind="hitting"), True) == "Alex · Leo’s paid hitting"


def test_blocker_settle_details() -> None:
    assert settle_detail(_booking(), True) == "$60 due"
    assert settle_detail(_booking(paymentStatus="confirmed"), True) is None
    assert settle_detail(_booking(paymentStatus="charging", dueCents=0), True) == "$60 · card payment going through"
    assert settle_detail(_booking(sentMethod="venmo", sentAt="now", sentCents=3500), True) == "$35 reported · waiting for Alex"
    assert settle_detail(_booking(sentMethod="venmo", sentAt="now", sentCents=3500), False) == "$35 reported · waiting for you"


def _reg(**over: object) -> dict:
    row: dict = {
        "title": "Summer Camp",
        "playerName": "Leo Payer",
        "junior": True,
        "amountCents": 0,
        "dueCents": 0,
        "sentCents": 0,
        "paymentStatus": "none",
        "sentMethod": None,
        "sentAt": None,
        "coachName": "Alex Rivera",
    }
    row.update(over)
    return row


def test_reg_titles() -> None:
    assert reg_title(_reg(), True) == "Alex · Leo’s Summer Camp"
    assert reg_title(_reg(), False) == "Leo · Summer Camp"
