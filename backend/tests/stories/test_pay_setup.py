from __future__ import annotations

from uuid import uuid4

import httpx
import pytest

from app.core import db as _db
from tests.stories import people as _people


async def _fresh_coach() -> tuple[dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    await _db.db.query(
        "UPDATE providers SET pay_setup_at = null, takes_cash = false, venmo_handle = null, zelle_contact = null WHERE id = $1", [teacher["providerId"]]
    )
    return teacher, coach


async def _stamp(teacher: dict) -> str | None:
    [row] = await _db.db.query("SELECT pay_setup_at AS s FROM providers WHERE id = $1", [teacher["providerId"]])
    return row["s"].isoformat() if row["s"] else None


@pytest.mark.parametrize(
    "body",
    [{}, {"venmoHandle": ""}, {"venmoHandle": None}, {"zelleContact": "   "}, {"zelleContact": None}, {"takesCash": False}],
)
async def test_blank_saves_leave_fresh_provider_unbookable(api: httpx.AsyncClient, body: dict) -> None:
    teacher, coach = await _fresh_coach()
    saved = await api.patch("/v1/coach/pay-methods", headers={**coach, "Idempotency-Key": uuid4().hex}, json=body)
    assert saved.status_code in (200, 400), saved.text[:300]
    assert await _stamp(teacher) is None
    steps = await api.get("/v1/coach/setup/steps", headers=coach)
    assert steps.json()["canTakeBookings"] is False


@pytest.mark.parametrize("body", [[{"takesCash": True}], [{"venmoHandle": "alex-tennis"}], [{"zelleContact": "alex@example.com"}]])
async def test_explicit_method_sets_provider_up(api: httpx.AsyncClient, body: list[dict]) -> None:
    teacher, coach = await _fresh_coach()
    saved = await api.patch("/v1/coach/pay-methods", headers={**coach, "Idempotency-Key": uuid4().hex}, json=body[0])
    assert saved.status_code == 200, saved.text[:300]
    assert await _stamp(teacher) is not None
    steps = await api.get("/v1/coach/setup/steps", headers=coach)
    assert steps.json()["canTakeBookings"] is True


async def test_setup_keeps_original_timestamp(api: httpx.AsyncClient) -> None:
    teacher, coach = await _fresh_coach()
    assert (await api.patch("/v1/coach/pay-methods", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"venmoHandle": "alex-tennis"})).status_code == 200
    first = await _stamp(teacher)
    assert first is not None
    await _db.db.query("UPDATE providers SET pay_setup_at = pay_setup_at - interval '3 days' WHERE id = $1", [teacher["providerId"]])
    aged = await _stamp(teacher)
    assert aged is not None and aged < first
    assert (await api.patch("/v1/coach/pay-methods", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"takesCash": True})).status_code == 200
    assert (await api.patch("/v1/coach/pay-methods", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"venmoHandle": None})).status_code == 200
    assert (await api.patch("/v1/coach/pay-methods", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert await _stamp(teacher) == aged
    steps = await api.get("/v1/coach/setup/steps", headers=coach)
    assert steps.json()["canTakeBookings"] is True
