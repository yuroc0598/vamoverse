import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.people import coach, player


async def test_safety_submit_review_approve_and_reject(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Safe Coach")
    await db.db.query("UPDATE providers SET safety_status = 'rejected' WHERE id = $1", [teacher["providerId"]])
    admin, admin_headers = await player("Safety Admin")
    await db.db.query("UPDATE users SET is_admin = true WHERE id = $1", [admin["userId"]])
    sent = await api.post("/v1/coach/safety-check", headers=keyed(teacher_headers), json={"method": "usta_safe_play", "reference": "SP-123"})
    assert sent.status_code == 204, sent.text[:300]
    queued = await db.db.query("SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'admin.safety_review'", [admin["userId"]])
    assert len(queued) == 1
    pending = await api.get("/v1/admin/safety-checks", headers=admin_headers)
    assert pending.status_code == 200, pending.text[:300]
    assert [p["providerId"] for p in pending.json()["items"]] == [teacher["providerId"]]
    approved = await api.post(f"/v1/admin/safety-checks/{teacher['providerId']}/review", headers=keyed(admin_headers), json={"approve": True})
    assert approved.status_code == 204, approved.text[:300]
    [status] = await db.db.query("SELECT safety_status FROM providers WHERE id = $1", [teacher["providerId"]])
    assert status["safety_status"] == "verified"
    seen = await db.db.query("SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'provider.safety_reviewed'", [teacher["userId"]])
    assert len(seen) == 1
    repeat = await api.post(f"/v1/admin/safety-checks/{teacher['providerId']}/review", headers=keyed(admin_headers), json={"approve": True})
    assert repeat.status_code == 404, repeat.text[:200]
    second, second_headers = await coach("Second Coach")
    await db.db.query("UPDATE providers SET safety_status = 'rejected' WHERE id = $1", [second["providerId"]])
    sent = await api.post("/v1/coach/safety-check", headers=keyed(second_headers), json={"method": "background_check", "reference": "BC-9"})
    assert sent.status_code == 204, sent.text[:300]
    rejected = await api.post(f"/v1/admin/safety-checks/{second['providerId']}/review", headers=keyed(admin_headers), json={"approve": False})
    assert rejected.status_code == 204, rejected.text[:300]
    [status] = await db.db.query("SELECT safety_status FROM providers WHERE id = $1", [second["providerId"]])
    assert status["safety_status"] == "rejected"


async def test_safety_resubmit_while_verified_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Verified Coach")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    sent = await api.post("/v1/coach/safety-check", headers=keyed(teacher_headers), json={"method": "usta_safe_play", "reference": "SP-1"})
    assert sent.status_code == 409, sent.text[:200]
