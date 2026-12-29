from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service.aliases import assign_aliases
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_big_group_alias_nouns_unique_numbered_past_list(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("INSERT INTO student_groups (id, provider_id, name) VALUES ('grp_big', $1, 'Big')", [coach["providerId"]])
    [conv] = await db.db.query(
        "INSERT INTO conversations (id, provider_id, kind, group_id, title, mode) VALUES ('cnv_big', $1, 'group', 'grp_big', 'Big', 'chat') RETURNING id",
        [coach["providerId"]],
    )
    await db.db.query(
        "INSERT INTO users (id, email, display_name) SELECT 'usr_big' || i, 'big' || i || '@example.com', 'Big ' || i FROM generate_series(1, 300) i"
    )
    await db.db.query("INSERT INTO conversation_members (conversation_id, user_id) SELECT $1, 'usr_big' || i FROM generate_series(1, 300) i", [conv["id"]])
    await assign_aliases(conv["id"])
    rows = await db.db.query("SELECT alias, alias_noun AS noun FROM conversation_members WHERE conversation_id = $1", [conv["id"]])
    assert len(rows) == 300
    assert len({r["noun"] for r in rows}) == 300


async def test_global_search_finds_adults_not_juniors(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    dave = await world.player("Dave Chen")
    ana = await world.player("Ana Ruiz")
    mia = await world.junior(dave, "Mia Chen", 2014)
    zoe = await world.junior(ana, "Zoe Ruiz", 2015)
    for kid in (mia, zoe):
        await db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    await world.lesson(coach, title="Junior Group", audience="juniors", capacity=10)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who, kid in ((dave, mia), (ana, zoe)):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"], "playerIds": [kid["id"]]})
        assert booked.status_code == 201, booked.text[:200]
    found = await api.post("/v1/threads/search", headers=await on_the_phone(coach), json={"q": "zoe"})
    assert found.status_code == 200, found.text[:200]
    assert found.json()["people"] == []
    dave_found = await api.post("/v1/threads/search", headers=await on_the_phone(dave), json={"q": "ana"})
    assert dave_found.status_code == 200, dave_found.text[:200]
    assert [p["name"] for p in dave_found.json()["people"]] == ["Ana Ruiz"]
    coach_found = await api.post("/v1/threads/search", headers=await on_the_phone(dave), json={"q": "alex"})
    assert coach_found.status_code == 200, coach_found.text[:200]
    assert any(p.get("target", {}).get("userId") == coach["userId"] for p in coach_found.json()["people"])
