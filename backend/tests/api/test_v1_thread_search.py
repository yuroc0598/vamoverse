from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_search_reads_app_lines_with_current_names(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Find")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Find")
    noah = await world.junior(parent, "Noah Find", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    lesson = await world.lesson(teacher, title="Found", kind="group", audience="juniors", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[noah["id"]], method="cash")
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", [teacher["providerId"], parent["userId"]]
    )
    said = await api.post(f"/v1/threads/{thread['id']}/messages", headers=_new(await on_the_phone(parent)), json={"body": "Noah is excited"})
    assert said.status_code == 201, said.text[:200]
    await db.db.query("UPDATE players SET display_name = 'Taylor Find' WHERE id = $1", [noah["id"]])
    phone = await on_the_phone(teacher)
    new = await api.post(f"/v1/threads/{thread['id']}/search", headers=phone, json={"q": "Taylor"})
    assert new.status_code == 200, new.text[:200]
    hits = new.json()["items"]
    assert any("Taylor" in h["text"] and "booked" in h["text"] for h in hits)
    assert all("Noah is excited" not in h["text"] for h in hits)
    old = await api.post(f"/v1/threads/{thread['id']}/search", headers=phone, json={"q": "Noah"})
    assert old.status_code == 200, old.text[:200]
    olds = old.json()["items"]
    assert any("Noah is excited" in h["text"] for h in olds)
    assert all("booked" not in h["text"] for h in olds)


async def test_search_hit_opens_every_kind(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Jump")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Jump")
    noah = await world.junior(parent, "Noah Jump", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    friend = await world.player("Finn Jump")
    [contact] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [friend["userId"]])
    lesson = await world.lesson(teacher, title="Hopped", kind="group", audience="juniors", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[noah["id"]], method="cash")
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", [teacher["providerId"], parent["userId"]]
    )
    phone = _new(await on_the_phone(parent))
    said = await api.post(f"/v1/threads/{thread['id']}/messages", headers=phone, json={"body": "see you at Sunnyvale"})
    assert said.status_code == 201, said.text[:200]
    pinned = await api.post(
        f"/v1/threads/{thread['id']}/messages",
        headers=_new(await on_the_phone(parent)),
        json={"location": {"lat": 37.0, "lng": -122.0, "label": "Sunnyvale Courts"}},
    )
    assert pinned.status_code == 201, pinned.text[:200]
    shared = await api.post(f"/v1/threads/{thread['id']}/messages", headers=_new(await on_the_phone(parent)), json={"contact": {"player_id": contact["id"]}})
    assert shared.status_code == 201, shared.text[:200]
    viewer = await on_the_phone(teacher)
    for q, want in (("Sunnyvale", "see you at Sunnyvale"), ("Sunnyvale Courts", "Sunnyvale Courts"), ("Finn Jump", "Finn Jump"), ("booked", "booked")):
        found = await api.post(f"/v1/threads/{thread['id']}/search", headers=viewer, json={"q": q})
        assert found.status_code == 200, found.text[:200]
        hits = [h for h in found.json()["items"] if want in h["text"]]
        assert hits, q
        opened = await api.get(f"/v1/threads/{thread['id']}/search-hits/{hits[0]['messageId']}", headers=viewer)
        assert opened.status_code == 200, (q, opened.text[:200])
        assert opened.json()["anchorId"] == hits[0]["messageId"]
