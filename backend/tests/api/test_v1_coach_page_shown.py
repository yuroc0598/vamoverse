from __future__ import annotations

from typing import Any

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.test_camp_spot_fees import _camp as _make_camp
from tests.stories.test_camp_spot_fees import _in as _in_days


async def _coach_with_class_and_camp(api: httpx.AsyncClient, name: str) -> tuple[dict, dict[str, str], str]:
    teacher = await world.coach(name)
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', stripe_account_id = 'acct_test_shown', charges_enabled = true, safety_status = 'verified' WHERE id = $1",
        [teacher["providerId"]],
    )
    await world.lesson(teacher, kind="group", title="Clinic", capacity=8, priceCents=4000, methods=["venmo"], startDate=world.in_days(2))
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    await _make_camp(api, phone, _in_days(9), _in_days(12), 15000)
    return teacher, phone, row["slug"]


async def _page(api: httpx.AsyncClient, slug: str, headers: dict[str, str] | None) -> dict[str, Any]:
    got = await api.get(f"/v1/coaches/{slug}", headers=headers or {})
    assert got.status_code == 200, got.text[:300]
    return got.json()


async def test_switch_off_hides_classes_and_camps(api: httpx.AsyncClient) -> None:
    _teacher, phone, slug = await _coach_with_class_and_camp(api, "Alex Rivera")
    dave = await on_the_phone(await world.player("Dave Kim"))
    await api.patch("/v1/me/profile-visibility", headers=phone, json={"openClasses": False})
    for headers in (dave, None):
        page = await _page(api, slug, headers)
        assert page["classesShown"] is False
        assert (page["groups"], page["camps"], page["openTimes"]) == ([], [], [])


async def test_self_sees_everything_with_switch_off(api: httpx.AsyncClient) -> None:
    _teacher, phone, slug = await _coach_with_class_and_camp(api, "Alex Rivera")
    await api.patch("/v1/me/profile-visibility", headers=phone, json={"openClasses": False})
    page = await _page(api, slug, phone)
    assert page["classesShown"] is True
    assert page["openTimes"] != [] and page["camps"] != []


async def test_switch_on_with_nothing_shows_true_and_empty(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Empty Erin")
    assert teacher["providerId"] is not None
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    dave = await on_the_phone(await world.player("Dave Kim"))
    page = await _page(api, row["slug"], dave)
    assert page["classesShown"] is True
    assert (page["groups"], page["camps"]) == ([], [])


async def test_hidden_class_keeps_camps(api: httpx.AsyncClient) -> None:
    teacher, _phone, slug = await _coach_with_class_and_camp(api, "Alex Rivera")
    assert teacher["providerId"] is not None
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1 AND kind = 'group'", [teacher["providerId"]])
    await db.db.query(
        "INSERT INTO my_page_hidden_offerings (provider_id, offering_id, hidden_at) VALUES ($1, $2, now())", [teacher["providerId"], offering["id"]]
    )
    dave = await on_the_phone(await world.player("Dave Kim"))
    page = await _page(api, slug, dave)
    assert page["classesShown"] is True
    assert page["camps"] != [] and page["openTimes"] == []
