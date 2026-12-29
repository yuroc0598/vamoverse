import re

import httpx

from app.core import db
from app.domains.coaches.service.certifications import MAX_CERTIFICATIONS, enqueue_certification_reminders
from tests import world
from tests.api.people import delete_account
from tests.stories.conftest import keyed
from tests.stories.people import coach, player


def day(n: int) -> str:
    return world.in_days(n)


async def save(api: httpx.AsyncClient, headers: dict, **cert) -> httpx.Response:
    return await api.post("/v1/coach/certifications", headers=keyed(headers), json=cert)


async def listed(api: httpx.AsyncClient, headers: dict) -> list:
    got = await api.get("/v1/coach/certifications", headers=headers)
    assert got.status_code == 200, got.text[:200]
    return got.json()["items"]


async def reminders(user_id: str) -> list:
    return await db.db.query("SELECT kind, body, link FROM notifications WHERE user_id = $1 AND kind = 'certification.expiring'", [user_id])


async def test_certification_add_edit_list_delete(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")
    saved = await save(api, headers, name="USPTA", level="Elite", yearEarned=2019, proofUrl="https://example.com/p")
    assert saved.status_code == 201, saved.text[:300]
    body = saved.json()
    assert body["name"] == "USPTA" and body["level"] == "Elite" and body["yearEarned"] == 2019
    assert body["expiresOn"] is None and body["proofUrl"] == "https://example.com/p" and body["expired"] is False
    edited = await api.patch(
        f"/v1/coach/certifications/{body['id']}",
        headers=headers,
        json={"name": "USPTA", "level": None, "yearEarned": 2018, "expiresOn": day(400), "proofUrl": ""},
    )
    assert edited.status_code == 200, edited.text[:300]
    assert edited.json()["id"] == body["id"]
    assert edited.json()["level"] is None and edited.json()["yearEarned"] == 2018
    assert edited.json()["proofUrl"] is None and edited.json()["expiresOn"] == day(400)
    assert len(await listed(api, headers)) == 1
    deleted = await api.delete(f"/v1/coach/certifications/{body['id']}", headers=headers)
    assert deleted.status_code == 204, deleted.text[:200]
    assert await listed(api, headers) == []


async def test_certifications_providers_only_and_own(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")
    _, other_headers = await coach("Coach Bo")
    _, player_headers = await player("Maya Chen")
    refused = await api.get("/v1/coach/certifications", headers=player_headers)
    assert refused.status_code == 403, refused.text[:200]
    saved = await save(api, headers, name="PTR", yearEarned=2020)
    others_save = await api.patch(f"/v1/coach/certifications/{saved.json()['id']}", headers=other_headers, json={"name": "Mine now", "yearEarned": 2020})
    assert others_save.status_code == 404, others_save.text[:200]
    others_delete = await api.delete(f"/v1/coach/certifications/{saved.json()['id']}", headers=other_headers)
    assert others_delete.status_code == 404, others_delete.text[:200]
    assert await listed(api, other_headers) == []


async def test_certifications_work_for_hitters(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Hitter Sam")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(headers), json={"offersHitting": True, "offersCoaching": False})
    assert hitting.status_code == 200, hitting.text[:200]
    saved = await save(api, headers, name="ITF", yearEarned=2022)
    assert saved.json()["name"] == "ITF"


async def test_certification_validation(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")

    bad = [
        {"name": "PTR", "yearEarned": 2020, "proofUrl": "http://example.com"},
        {"name": "PTR", "yearEarned": 1900},
        {"name": "PTR", "yearEarned": world.current_year() + 5},
        {"name": "PTR", "yearEarned": 2020, "expiresOn": "2019-06-01"},
        {"name": "  ", "yearEarned": 2020},
    ]
    for cert in bad:
        refused = await save(api, headers, **cert)
        assert refused.status_code == 422, (cert, refused.text[:200])


async def test_certification_limit(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")
    for i in range(MAX_CERTIFICATIONS):
        saved = await save(api, headers, name=f"Cert {i}", yearEarned=2020)
        assert saved.status_code == 201, saved.text[:300]
    refused = await save(api, headers, name="One more", yearEarned=2020)
    assert refused.status_code == 409, refused.text[:200]


async def test_certifications_public_page_hides_expired(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    await save(api, teacher_headers, name="USPTA", level="Elite", yearEarned=2019, expiresOn=day(100))
    await save(api, teacher_headers, name="PTR", yearEarned=2010, expiresOn=day(-1))
    [ptr] = [c for c in await listed(api, teacher_headers) if c["name"] == "PTR"]
    assert ptr["expired"] is True
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    profile = await api.get(f"/v1/coaches/{slug['slug']}", headers=teacher_headers)
    assert [c["name"] for c in profile.json()["provider"]["certifications"]] == ["USPTA"]
    [uspta] = profile.json()["provider"]["certifications"]
    assert uspta == {"name": "USPTA", "level": "Elite", "yearEarned": 2019, "expiresOn": day(100), "proofUrl": None}
    public = await api.get(f"/v1/coaches/{slug['slug']}/schedule", headers=teacher_headers)
    assert len(public.json()["provider"]["certifications"]) == 1


async def test_certification_expiry_reminders(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    soon = await save(api, teacher_headers, name="USPTA", yearEarned=2019, expiresOn=day(20))
    await save(api, teacher_headers, name="PTR", yearEarned=2019, expiresOn=day(31))
    await save(api, teacher_headers, name="ITF", yearEarned=2019, expiresOn=day(-2))
    await enqueue_certification_reminders(db.db)
    await enqueue_certification_reminders(db.db)
    sent = await reminders(teacher["userId"])
    assert len(sent) == 1
    assert sent[0]["link"] == "/settings/business"
    assert "USPTA expires in 20 days" in sent[0]["body"]

    assert not re.search(r"\d{4}-\d{2}-\d{2}", sent[0]["body"])
    edited = await api.patch(
        f"/v1/coach/certifications/{soon.json()['id']}", headers=teacher_headers, json={"name": "USPTA", "yearEarned": 2019, "expiresOn": day(25)}
    )
    assert edited.status_code == 200, edited.text[:300]
    await enqueue_certification_reminders(db.db)
    assert len(await reminders(teacher["userId"])) == 2


async def test_certification_reminders_stop_on_delete(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    saved = await save(api, teacher_headers, name="USPTA", yearEarned=2019, expiresOn=day(10))
    deleted = await api.delete(f"/v1/coach/certifications/{saved.json()['id']}", headers=teacher_headers)
    assert deleted.status_code == 204, deleted.text[:200]
    await enqueue_certification_reminders(db.db)
    assert await reminders(teacher["userId"]) == []


async def test_certifications_deleted_with_account(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")
    saved = await save(api, headers, name="USPTA", yearEarned=2019)
    assert saved.status_code == 201, saved.text[:300]
    deleted = await delete_account(api, keyed(headers))
    assert deleted.status_code in (200, 204), deleted.text[:300]
    assert await db.db.query("SELECT 1 FROM provider_certifications") == []


async def test_certification_change_missing_is_not_found(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")
    missing = await api.patch("/v1/coach/certifications/cer_missing", headers=headers, json={"name": "Nope", "yearEarned": 2020})
    assert missing.status_code == 404, missing.text[:200]
