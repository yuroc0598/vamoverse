from datetime import UTC, datetime
from itertools import count

import httpx
import pytest

from app.core import clock
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

_NAMES = ("Amy", "Bo", "Cy", "Dee", "Eli", "Fay", "Gus", "Hal")
_seq = count()


async def _add(api: httpx.AsyncClient, mine: dict, year: int) -> httpx.Response:
    return await api.post(
        "/v1/players", headers=keyed(mine), json={"name": f"{_NAMES[next(_seq) % len(_NAMES)]} Yearkid", "birthYear": year, "guardianConsent": True}
    )


@pytest.mark.parametrize(
    "at",
    [
        datetime(2026, 12, 31, 23, 59, tzinfo=UTC),
        datetime(2027, 1, 1, 0, 1, tzinfo=UTC),
    ],
)
async def test_seventeen_still_allowed_around_pacific_midnight(api: httpx.AsyncClient, at: datetime) -> None:
    mine = await on_the_phone(await world.player("Pat Year"))
    clock.pin(at)
    try:
        added = await _add(api, mine, 2009)
        assert added.status_code == 201, added.text[:300]
        too_old = await _add(api, mine, 2008)
        assert too_old.status_code == 422, too_old.text[:200]
        assert too_old.json()["error"]["details"]["field"] == "birthYear"
    finally:
        clock.pin(None)


async def test_newborn_year_passes_schema_where_next_year_started(api: httpx.AsyncClient) -> None:
    mine = await on_the_phone(await world.player("Pat Tokyo"))
    clock.pin(datetime(2026, 12, 31, 16, 0, tzinfo=UTC))
    try:
        grown = await _add(api, mine, 2025)
        assert grown.status_code == 201, grown.text[:300]
        baby = await _add(api, mine, 2026)
        assert baby.status_code == 400, baby.text[:200]
        assert baby.json()["error"]["details"]["reason"] == "birth_year_too_young"
    finally:
        clock.pin(None)


async def test_midyear_bounds_unchanged(api: httpx.AsyncClient) -> None:
    mine = await on_the_phone(await world.player("Pat June"))
    clock.pin(datetime(2026, 6, 1, 12, 0, tzinfo=UTC))
    try:
        assert (await _add(api, mine, 2009)).status_code == 201
        assert (await _add(api, mine, 2025)).status_code == 201
        assert (await _add(api, mine, 2008)).status_code == 422
        assert (await _add(api, mine, 2026)).status_code == 422
    finally:
        clock.pin(None)
