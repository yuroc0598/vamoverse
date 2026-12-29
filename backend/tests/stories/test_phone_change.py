import httpx
import pytest

from app.core import db, settings
from app.domains.notifications.service import dispatcher
from app.domains.notifications.service import phone_change_notices as pcn
from app.domains.notifications.service.dispatcher import deliver_pending
from app.domains.notifications.service.phone_change_notices import deliver_phone_change_notices, safe_provider_error
from tests.stories import people


def _sentinel(monkeypatch: pytest.MonkeyPatch) -> dict[str, list]:

    calls: dict[str, list] = {"email": [], "sms": []}

    async def fake_email(email: dict) -> None:
        calls["email"].append(email)

    async def fake_sms(to: str, body: str) -> bool:
        calls["sms"].append((to, body))
        return True

    monkeypatch.setattr(dispatcher, "send_email", fake_email)
    monkeypatch.setattr(dispatcher, "send_sms", fake_sms)
    monkeypatch.setattr(pcn, "send_email", fake_email)
    monkeypatch.setattr(pcn, "send_sms", fake_sms)
    return calls


async def _seed(database: db.Db, user_id: str, notice_id: str, prev_email: str | None = "old@example.com") -> None:
    await database.query(
        "INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, email_status) VALUES ($1, $2, '+14155550100', $3, '0100', $4)",
        [notice_id, user_id, prev_email, "pending" if prev_email else "skipped"],
    )


async def _row(database: db.Db, notice_id: str) -> dict:
    [row] = await database.query(
        "SELECT sms_status AS sms, email_status AS email, last_error AS err, prev_email AS pe, prev_phone AS pp FROM phone_change_notices WHERE id = $1",
        [notice_id],
    )
    return row


async def test_both_channels_sent_and_redacted(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person, _ = await people.player("Maya Chen")
    await _seed(database, person["userId"], "pcn_1")
    assert await deliver_phone_change_notices(database) == 1
    row = await _row(database, "pcn_1")
    assert (row["sms"], row["email"], row["err"], row["pe"], row["pp"]) == ("sent", "sent", None, None, "redacted")
    assert calls["sms"] == [
        (
            "+14155550100",
            "The mobile number on your Vamoverse account changed to one ending in 0100. If you didn’t make this change, contact Vamoverse support.",
        )
    ]
    assert calls["email"][0]["to"] == "old@example.com"
    assert calls["email"][0]["subject"] == "Your Vamoverse mobile number changed"
    assert await deliver_phone_change_notices(database) == 0


async def test_no_prev_email_skips_email(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)
    person, _ = await people.player("Maya Chen")
    await database.query(
        "INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, email_status)"
        " VALUES ('pcn_2', $1, '+14155550100', NULL, '0100', 'skipped')",
        [person["userId"]],
    )
    assert await deliver_phone_change_notices(database) == 1
    assert (await _row(database, "pcn_2"))["email"] == "skipped"


async def test_sms_off_fails_with_reason(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)
    person, _ = await people.player("Maya Chen")
    await _seed(database, person["userId"], "pcn_3")
    settings.override({"NODE_ENV": "production"})
    try:
        assert await deliver_phone_change_notices(database) == 1
    finally:
        settings.override(None)
    [row] = await database.query("SELECT sms_status AS sms, sms_reason AS reason FROM phone_change_notices WHERE id = 'pcn_3'")
    assert (row["sms"], row["reason"]) == ("failed", "delivery_off")


async def test_provider_errors_named_retried_then_given_up(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def sms_boom(to: str, body: str) -> bool:
        raise RuntimeError("Twilio 400: bad")

    async def email_boom(email: dict) -> None:

        raise httpx.ConnectError("no route")

    monkeypatch.setattr(pcn, "send_sms", sms_boom)
    monkeypatch.setattr(pcn, "send_email", email_boom)
    person, _ = await people.player("Maya Chen")
    await _seed(database, person["userId"], "pcn_4")
    assert await deliver_phone_change_notices(database) == 1
    row = await _row(database, "pcn_4")
    assert (row["sms"], row["email"]) == ("pending", "pending")
    assert row["err"] == "twilio_400 | provider_error_TypeError"
    for _ in range(5):
        await database.query("UPDATE phone_change_notices SET next_attempt_at = now() WHERE id = 'pcn_4'")
        await deliver_phone_change_notices(database)
    done = await _row(database, "pcn_4")
    assert (done["sms"], done["email"]) == ("failed", "failed")


async def test_budget_suppressed_skips_sms(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)
    person, _ = await people.player("Maya Chen")
    await _seed(database, person["userId"], "pcn_5a")
    settings.override({"TWILIO_ACCOUNT_SID": "ACxxx", "TWILIO_AUTH_TOKEN": "t", "TWILIO_FROM": "+15550001111", "NODE_ENV": "test", "SMS_DAILY_BUDGET": "1"})
    try:
        assert await deliver_phone_change_notices(database) == 1
        assert (await _row(database, "pcn_5a"))["sms"] == "sent"
        await _seed(database, person["userId"], "pcn_5")
        assert await deliver_phone_change_notices(database) == 1
    finally:
        settings.override(None)
    assert (await _row(database, "pcn_5"))["sms"] == "skipped"


async def test_runs_inside_dispatch(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)
    person, _ = await people.player("Maya Chen")
    await _seed(database, person["userId"], "pcn_6")
    await deliver_pending(database)
    assert (await _row(database, "pcn_6"))["sms"] == "sent"


def test_safe_provider_error_names() -> None:

    assert safe_provider_error(RuntimeError("Twilio 400: bad")) == "twilio_400"
    assert safe_provider_error(RuntimeError("Resend 422: nope")) == "resend_422"
    assert safe_provider_error(httpx.ConnectError("x")) == "provider_error_TypeError"
    assert safe_provider_error(RuntimeError("mystery with 1234567 inside")) == "provider_error_RuntimeError"
    assert safe_provider_error(ValueError("odd name 1")) == "provider_error_ValueError"


async def _attempts(database: db.Db, notice_id: str, n: int) -> None:
    await database.query("UPDATE phone_change_notices SET attempts = $2 WHERE id = $1", [notice_id, n])


async def test_give_up_with_sms_already_sent(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def email_boom(email: dict) -> None:
        raise RuntimeError("Resend 500: down")

    monkeypatch.setattr(pcn, "send_email", email_boom)
    person, _ = await people.player("Maya Chen")
    await database.query(
        "INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, sms_status, attempts)"
        " VALUES ('pcn_7', $1, '+14155550100', 'old@example.com', '0100', 'sent', 5)",
        [person["userId"]],
    )
    assert await deliver_phone_change_notices(database) == 1
    row = await _row(database, "pcn_7")
    assert (row["sms"], row["email"]) == ("sent", "failed")
    assert (row["err"], row["pe"], row["pp"]) == (None, None, "redacted")


async def test_give_up_with_email_already_sent(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def sms_boom(to: str, body: str) -> bool:
        raise RuntimeError("Twilio 500: down")

    monkeypatch.setattr(pcn, "send_sms", sms_boom)
    person, _ = await people.player("Maya Chen")
    await database.query(
        "INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, email_status, attempts)"
        " VALUES ('pcn_8', $1, '+14155550100', 'old@example.com', '0100', 'sent', 5)",
        [person["userId"]],
    )
    assert await deliver_phone_change_notices(database) == 1
    row = await _row(database, "pcn_8")
    assert (row["sms"], row["email"]) == ("failed", "sent")
    assert (row["err"], row["pe"], row["pp"]) == (None, None, "redacted")


async def test_give_up_after_success_has_no_error(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)
    person, _ = await people.player("Maya Chen")
    await _seed(database, person["userId"], "pcn_9")
    await _attempts(database, "pcn_9", 5)
    assert await deliver_phone_change_notices(database) == 1
    row = await _row(database, "pcn_9")
    assert (row["sms"], row["email"], row["err"]) == ("sent", "sent", None)


async def test_sms_send_false_marks_failed(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def sms_off(to: str, body: str) -> bool:
        return False

    monkeypatch.setattr(pcn, "send_sms", sms_off)
    person, _ = await people.player("Maya Chen")
    await _seed(database, person["userId"], "pcn_10")
    assert await deliver_phone_change_notices(database) == 1
    row = await _row(database, "pcn_10")
    assert (row["sms"], row["email"]) == ("failed", "sent")


async def test_two_failing_notices_share_one_run(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def sms_boom(to: str, body: str) -> bool:
        raise RuntimeError("Twilio 500: down")

    async def email_boom(email: dict) -> None:
        raise RuntimeError("Resend 500: down")

    monkeypatch.setattr(pcn, "send_sms", sms_boom)
    monkeypatch.setattr(pcn, "send_email", email_boom)
    person, _ = await people.player("Maya Chen")
    await _seed(database, person["userId"], "pcn_11")
    await _seed(database, person["userId"], "pcn_12")
    assert await deliver_phone_change_notices(database) == 2
    assert (await _row(database, "pcn_11"))["sms"] == "pending"
    assert (await _row(database, "pcn_12"))["sms"] == "pending"
    assert (await _row(database, "pcn_11"))["err"] == "twilio_500 | resend_500"
    assert (await _row(database, "pcn_12"))["err"] == "twilio_500 | resend_500"
