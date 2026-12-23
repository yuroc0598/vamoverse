import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, signup


async def _person(api: httpx.AsyncClient, phone: str, name: str) -> tuple[dict[str, str], str]:
    token = await signup(api, phone, name)
    headers = {"authorization": f"Bearer {token}"}
    actor = (
        await api.post(
            "/v1/me/onboarding",
            headers=headers,
            json={"displayName": name, "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}},
        )
    ).json()["actor"]
    return headers, actor["userId"]


async def test_chat_direct_group_unread_mute_block_report(api: httpx.AsyncClient, database: db.Db) -> None:
    maya_headers, _ = await _person(api, fresh_phone(), "Maya Chen")
    sam_headers, sam_user = await _person(api, fresh_phone(), "Sam Okafor")

    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": sam_user})
    assert asked.is_success, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=keyed(sam_headers), json={})
    assert accepted.is_success, accepted.text[:200]

    opened = await api.post("/v1/threads", headers=keyed(maya_headers), json={"userId": sam_user})
    assert opened.is_success, opened.text[:200]
    direct = opened.json()["threadId"]
    sent = await api.post(f"/v1/threads/{direct}/messages", headers=keyed(maya_headers), json={"body": "Hi Sam"})
    assert sent.is_success, sent.text[:200]
    assert sent.json()["body"] == "Hi Sam"

    group = await api.post("/v1/threads/groups", headers=keyed(maya_headers), json={"name": "Weekend crew", "userIds": [sam_user]})
    assert group.is_success, group.text[:200]
    room = group.json()["threadId"]
    posted = await api.post(f"/v1/threads/{room}/messages", headers=keyed(maya_headers), json={"body": "Who is in Sunday?"})
    assert posted.is_success, posted.text[:200]

    before = (await api.get("/v1/threads", headers=sam_headers)).json()["items"]
    assert {t["id"]: t["unread"] for t in before} == {direct: 1, room: 1}
    read = await api.get(f"/v1/threads/{room}/messages", headers=sam_headers)
    assert read.status_code == 200 and read.json()["messages"], read.text[:200]
    moved = await api.put(f"/v1/threads/{room}/read-position", headers=sam_headers, json={"throughMessageId": posted.json()["id"]})
    assert moved.status_code == 204, moved.text[:200]
    after = (await api.get("/v1/threads", headers=sam_headers)).json()["items"]
    counts = {t["id"]: t["unread"] for t in after}
    assert counts[direct] == 1
    assert counts[room] == 0

    muted = await api.put(f"/v1/threads/{room}/muted", headers=sam_headers, json={"muted": True})
    assert muted.json()["muted"] is True, muted.text[:200]
    blocked = await api.put(f"/v1/threads/{direct}/block", headers=sam_headers, json={})
    assert blocked.status_code == 204, blocked.text[:200]
    reported = await api.post(f"/v1/threads/{direct}/report", headers=keyed(sam_headers), json={"reason": "spam"})
    assert reported.status_code == 204, reported.text[:200]

    [row] = await database.query(
        "SELECT (SELECT count(*) FROM conversations WHERE id IN ($1, $2)) AS threads,"
        " (SELECT count(*) FROM messages WHERE conversation_id IN ($1, $2) AND kind = 'text') AS messages,"
        " (SELECT count(*) FROM message_reports WHERE conversation_id = $1) AS reports",
        [direct, room],
    )
    assert (row["threads"], row["messages"], row["reports"]) == (2, 2, 1)
