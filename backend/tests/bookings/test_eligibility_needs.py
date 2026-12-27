from __future__ import annotations

from app.domains.bookings.service.eligibility import player_level_text


def _session(**changes) -> dict:
    base = {"levelSystem": "utr", "levelMin": 6, "levelMax": 8, "discipline": None, "providerName": "Alex", "priceCents": 4000}
    base.update(changes)
    return base


def _player(**changes) -> dict:
    base = {"utrSingles": 5.2, "utrDoubles": None, "ntrp": None, "wtn": None, "tier": None}
    base.update(changes)
    return base


async def test_below_range_needs_the_range() -> None:
    assert player_level_text(_session(), _player())["note"] == "needs 6–8"


async def test_above_range_needs_the_range() -> None:
    assert player_level_text(_session(), _player(utrSingles=9.1))["note"] == "needs 6–8"


async def test_open_end_needs_words() -> None:
    assert player_level_text(_session(levelMax=None), _player())["note"] == "needs 6 and up"
    assert player_level_text(_session(levelMin=None), _player(utrSingles=9.1))["note"] == "needs up to 8"
