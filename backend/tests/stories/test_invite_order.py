import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def test_series_invites_read_back_in_posted_order(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Chen")
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": row["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    thread = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"userId": teacher["userId"]})).json()["threadId"]
    for i in range(5):
        made = await world.lesson(
            teacher, kind="private", title=f"Clinic {i}", capacity=1, audience="all", methods=["cash"], priceCents=9000, startTime=f"{9 + i:02}:00"
        )
        invited = await api.post(
            f"/v1/coach/sessions/{await people.session_id(made['offering']['id'])}/invites",
            headers=coach,
            json={"playerId": await people.player_id(maya["userId"])},
        )
        assert invited.status_code == 201, invited.text[:300]

    async def invite_ids() -> list[str]:
        read = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(maya))
        assert read.status_code == 200, read.text[:300]
        return [m["id"] for m in read.json()["messages"] if (m.get("update") or {}).get("kind") == "invite"]

    first = await invite_ids()
    assert len(first) == 5
    assert await invite_ids() == first
    ordered = await _db.db.query(
        "SELECT id FROM messages WHERE conversation_id = $1 AND kind = 'update' AND audience = 'others' ORDER BY created_at, id", [thread]
    )
    assert first == [r["id"] for r in ordered]
