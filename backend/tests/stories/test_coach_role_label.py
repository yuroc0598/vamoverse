import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.people import coach, player


async def settings(api: httpx.AsyncClient, headers: dict) -> dict:
    got = await api.get("/v1/coach/settings", headers=headers)
    assert got.status_code == 200, got.text[:200]
    return got.json()


async def page_label(api: httpx.AsyncClient, headers: dict, slug: str) -> str:
    page = await api.get(f"/v1/coaches/{slug}", headers=headers)
    assert page.status_code == 200, page.text[:200]
    return page.json()["provider"]["roleLabel"]


async def test_role_label_trims_caps_and_blanks_to_null(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Coach")
    too_long = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"roleLabel": "x" * 41})
    assert too_long.status_code == 422, too_long.text[:200]
    trimmed = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"roleLabel": "  Topspin Doctor  "})
    assert trimmed.status_code == 200, trimmed.text[:200]
    assert (await settings(api, headers))["roleLabel"] == "Topspin Doctor"
    blanked = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"roleLabel": "   "})
    assert blanked.status_code == 200, blanked.text[:200]
    assert (await settings(api, headers))["roleLabel"] is None


async def test_role_label_raw_in_settings_display_on_page(api: httpx.AsyncClient, database: db.Db) -> None:
    _, vera_headers = await player("Vera Viewer")
    _, headers = await coach("Alex Coach")
    assert (await settings(api, headers))["roleLabel"] is None
    assert await page_label(api, vera_headers, "alex-coach") == "Coach"
    updated = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"roleLabel": "Topspin Doctor"})
    assert updated.status_code == 200, updated.text[:200]
    assert (await settings(api, headers))["roleLabel"] == "Topspin Doctor"
    assert await page_label(api, vera_headers, "alex-coach") == "Topspin Doctor"


async def test_role_label_defaults_per_offers(api: httpx.AsyncClient, database: db.Db) -> None:
    _, vera_headers = await player("Vera Viewer")
    _, both_headers = await coach("Both Coach")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(both_headers), json={"offersHitting": True})
    assert hitting.status_code == 200, hitting.text[:200]
    both_slug = (await settings(api, both_headers))["slug"]
    assert await page_label(api, vera_headers, both_slug) == "Coach · Paid hitter"
    _, hal_headers = await coach("Hal Hitter")
    hal = await api.patch("/v1/coach/settings", headers=keyed(hal_headers), json={"offersHitting": True, "offersCoaching": False})
    assert hal.status_code == 200, hal.text[:200]
    hal_slug = (await settings(api, hal_headers))["slug"]
    assert await page_label(api, vera_headers, hal_slug) == "Paid hitter"


async def test_role_label_cannot_change_capabilities(api: httpx.AsyncClient, database: db.Db) -> None:
    _, vera_headers = await player("Vera Viewer")
    _, headers = await coach("Alex Coach")
    before = await settings(api, headers)
    updated = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"roleLabel": "Totally Not A Coach"})
    assert updated.status_code == 200, updated.text[:200]
    after = await settings(api, headers)
    assert after["roleLabel"] == "Totally Not A Coach"
    assert [after[k] for k in ("offersCoaching", "offersHitting", "listed", "plan")] == [
        before[k] for k in ("offersCoaching", "offersHitting", "listed", "plan")
    ]
    assert await page_label(api, vera_headers, after["slug"]) == "Totally Not A Coach"


async def test_settings_must_keep_an_offer(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Offer Keeper")
    refused = await api.patch("/v1/coach/settings", headers=headers, json={"offersCoaching": False, "offersHitting": False})
    assert refused.status_code == 400, refused.text[:200]
