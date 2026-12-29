import re

import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.people import coach, kids, player


async def _invite_code(api: httpx.AsyncClient, coach_headers: dict) -> str:

    page = (await api.get("/v1/coach/invite-page", headers=coach_headers)).json()["inviteUrl"]
    return re.search(r"invite=([0-9a-f]+)", page).group(1)


async def test_junior_only_family_flagged_and_sharing_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    dave, dave_headers = await player("Dave Kim")
    (noah,) = await kids(dave, ("Noah Kim",))
    joined = await api.post("/v1/me/coaches", headers=keyed(dave_headers), json={"code": await _invite_code(api, teacher_headers), "playerId": noah["id"]})
    assert joined.status_code == 201, joined.text[:300]
    _, sam_headers = await player("Sam Lee")
    sam_joined = await api.post("/v1/me/coaches", headers=keyed(sam_headers), json={"code": await _invite_code(api, teacher_headers)})
    assert sam_joined.status_code == 201, sam_joined.text[:300]
    contacts = await api.get("/v1/threads/contacts", headers=teacher_headers)
    juniors = [s for s in contacts.json()["students"] if s["junior"]]
    adults = [s for s in contacts.json()["students"] if not s["junior"]]
    assert len(juniors) == 1 and len(adults) == 1
    [row] = await db.db.query("SELECT guardian_user_id IS NOT NULL AS junior FROM players WHERE id = $1", [juniors[0]["target"]["playerId"]])
    assert row["junior"] is True
    started = await api.post("/v1/threads", headers=keyed(teacher_headers), json={"playerId": juniors[0]["target"]["playerId"]})
    assert started.status_code == 201, started.text[:300]
    refused = await api.post(
        f"/v1/threads/{started.json()['threadId']}/messages",
        headers=keyed(teacher_headers),
        json={"contact": {"playerId": juniors[0]["target"]["playerId"]}},
    )
    assert refused.status_code == 400, refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "contact_junior"
