from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _class_world() -> tuple:
    teacher = await world.coach("Alex Kin")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Kin")
    noah = await world.junior(dave, "Noah Kin", 2015)
    leo = await world.junior(dave, "Leo Kin", 2017)
    ellen = await world.player("Ellen Kin")
    mia = await world.junior(ellen, "Mia Kin", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"], mia["id"]]])
    lesson = await world.lesson(teacher, title="Kinship", kind="group", audience="all", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await world.booked(dave, session["id"], playerIds=[noah["id"], leo["id"]], method="cash")
    await world.booked(ellen, session["id"], playerIds=[mia["id"]], method="cash")
    return teacher, dave, ellen, lesson["offering"]["id"]


async def _series(api: httpx.AsyncClient, viewer: dict, offering_id: str) -> dict:
    listed = (await api.get("/v1/threads", headers=await on_the_phone(viewer))).json()
    [series] = [t for t in listed["items"] if t["kind"] == "offering" and t["offeringId"] == offering_id and t["sessionId"] is None]
    return series


async def test_coach_reads_parent_of_in_class(api: httpx.AsyncClient) -> None:
    teacher, dave, _ellen, offering_id = await _class_world()
    phone = await on_the_phone(teacher)
    series = await _series(api, teacher, offering_id)
    said = await api.post(f"/v1/threads/{series['id']}/messages", headers=_new(await on_the_phone(dave)), json={"body": "see you there"})
    assert said.status_code == 201, said.text[:200]
    members = (await api.get(f"/v1/threads/{series['id']}/members", headers=phone)).json()
    [entry] = [m for m in members["members"] if m["label"] == "Dave Kin"]
    assert [p["name"] for p in entry["parentOf"]] == ["Noah Kin", "Leo Kin"]
    assert [p["playerId"] for p in entry["parentOf"]] == [p["playerId"] for p in entry["players"] if p["name"] in ("Noah Kin", "Leo Kin")]
    [coach_entry] = [m for m in members["members"] if m.get("coach")]
    assert "parentOf" not in coach_entry
    read = (await api.get(f"/v1/threads/{series['id']}/messages", headers=phone)).json()
    [line] = [m for m in read["messages"] if m["body"] == "see you there"]
    assert [p["name"] for p in line["parentOf"]] == ["Noah Kin", "Leo Kin"]


async def test_family_never_reads_parent_of(api: httpx.AsyncClient) -> None:
    teacher, dave, _ellen, offering_id = await _class_world()
    phone = await on_the_phone(dave)
    series = await _series(api, dave, offering_id)
    said = await api.post(f"/v1/threads/{series['id']}/messages", headers=_new(await on_the_phone(teacher)), json={"body": "welcome all"})
    assert said.status_code == 201, said.text[:200]
    members = (await api.get(f"/v1/threads/{series['id']}/members", headers=phone)).json()
    assert "parentOf" not in str(members) and "Mia Kin" not in str(members)
    read = (await api.get(f"/v1/threads/{series['id']}/messages", headers=phone)).json()
    assert "parentOf" not in str(read) and "Mia Kin" not in str(read["messages"])


async def test_direct_thread_carries_parent_of_for_coach_only(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Solo")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Solo")
    noah = await world.junior(parent, "Noah Solo", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    lesson = await world.lesson(teacher, title="Solo Class", kind="group", audience="juniors", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[noah["id"]], method="cash")
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(parent)), json={"providerId": teacher["providerId"]})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    said = await api.post(f"/v1/threads/{thread_id}/messages", headers=_new(await on_the_phone(parent)), json={"body": "hi coach"})
    assert said.status_code == 201, said.text[:200]
    coach_read = (await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(teacher))).json()
    assert [p["name"] for p in coach_read["thread"]["parentOf"]] == ["Noah Solo"]
    [line] = [m for m in coach_read["messages"] if m["body"] == "hi coach"]
    assert [p["name"] for p in line["parentOf"]] == ["Noah Solo"]
    family_read = (await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(parent))).json()
    assert "parentOf" not in family_read["thread"] and all("parentOf" not in m for m in family_read["messages"])
