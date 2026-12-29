import httpx
import pytest

from app.core import db as _db
from app.domains.payments.service import core
from tests import world


async def test_zero_refund_request_is_free(api: httpx.AsyncClient, database: _db.Db) -> None:
    assert await core.request_refund(_db.db, "pay_missing", 0, {}) == 0
    assert await core.request_refund(_db.db, "pay_missing", 100, {}) == 0
    assert await core.record_refund(_db.db, "pay_missing", 100, 10, "app") == 0
    assert await core._settle_refund(_db.db, "rfd_missing") is False


async def test_off_session_without_card_is_blocked(api: httpx.AsyncClient, database: _db.Db) -> None:
    person = await world.player("No Card")
    teacher = await world.coach("Coach Paid")
    outcome = await core.create_off_session_payment(
        _db.db,
        {"providerId": teacher["providerId"], "payerUserId": person["userId"], "amountCents": 1000, "processingFeeCents": 0, "platformFeeCents": 0},
    )
    assert outcome == {"blocked": "no_card"}


async def test_expire_failures_stay_quiet(api: httpx.AsyncClient, database: _db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    class _Failing:
        async def expire_checkout(self, session_id: str) -> None:
            raise RuntimeError("stripe is down")

    async def _processor() -> _Failing:
        return _Failing()

    monkeypatch.setattr(core, "get_processor", _processor)
    await core.expire_checkouts(["cs_dead_1", "cs_dead_1"])
