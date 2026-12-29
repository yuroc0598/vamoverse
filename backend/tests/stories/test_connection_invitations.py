import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_connection_requests import findable


async def test_hide_pending_invitation_keeps_answer_working(api: httpx.AsyncClient, database: db.Db) -> None:
    (_maya, maya_headers), (dana, dana_headers) = await findable(api, "Maya Lee"), await findable(api, "Dana Cruz")
    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"], "note": "Hit Saturday?"})
    request_id = asked.json()["requestId"]
    for _ in range(2):
        hidden = await api.post(f"/v1/connection-requests/{request_id}/hide", headers=keyed(dana_headers))
        assert hidden.status_code == 204, hidden.text[:200]
    dana_list = await api.get("/v1/connection-requests", headers=dana_headers)
    assert dana_list.json()["incoming"] == [] and dana_list.json()["past"] == []
    maya_list = await api.get("/v1/connection-requests", headers=maya_headers)
    assert [r["requestId"] for r in maya_list.json()["outgoing"]] == [request_id]
    accepted = await api.post(f"/v1/connection-requests/{request_id}/accept", headers=keyed(dana_headers))
    assert accepted.status_code == 201, accepted.text[:300]
    assert accepted.json()["threadId"].startswith("cnv_")


async def test_past_keeps_decided_until_each_side_deletes(api: httpx.AsyncClient, database: db.Db) -> None:
    (_maya, maya_headers), (dana, dana_headers), (_sam, sam_headers) = (
        await findable(api, "Maya Lee"),
        await findable(api, "Dana Cruz"),
        await findable(api, "Sam Hill"),
    )
    kept = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"], "note": "Hit Saturday?"})
    dropped = await api.post("/v1/connection-requests", headers=keyed(sam_headers), json={"userId": dana["userId"], "note": "Sunday?"})
    assert (await api.post(f"/v1/connection-requests/{kept.json()['requestId']}/accept", headers=keyed(dana_headers))).status_code == 201
    assert (await api.post(f"/v1/connection-requests/{dropped.json()['requestId']}/decline", headers=keyed(dana_headers))).status_code == 204
    dana_list = await api.get("/v1/connection-requests", headers=dana_headers)
    assert dana_list.json()["incoming"] == []
    by_id = {p["requestId"]: p for p in dana_list.json()["past"]}
    assert by_id[dropped.json()["requestId"]]["status"] == "declined"
    assert by_id[dropped.json()["requestId"]]["direction"] == "incoming"
    assert by_id[dropped.json()["requestId"]]["note"] == "Sunday?"
    assert by_id[kept.json()["requestId"]]["status"] == "accepted"
    assert by_id[kept.json()["requestId"]]["direction"] == "incoming"
    assert by_id[kept.json()["requestId"]]["note"] == "Hit Saturday?"
    assert by_id[dropped.json()["requestId"]]["person"]["name"] == "Sam Hill"
    maya_list = await api.get("/v1/connection-requests", headers=maya_headers)
    assert [(p["requestId"], p["status"], p["direction"]) for p in maya_list.json()["past"]] == [(kept.json()["requestId"], "accepted", "outgoing")]
    sam_list = await api.get("/v1/connection-requests", headers=sam_headers)
    assert sam_list.json()["past"] == []
    assert [r["requestId"] for r in sam_list.json()["outgoing"]] == [dropped.json()["requestId"]]
    assert (await api.post(f"/v1/connection-requests/{dropped.json()['requestId']}/hide", headers=keyed(dana_headers))).status_code == 204
    dana_list = await api.get("/v1/connection-requests", headers=dana_headers)
    assert [p["requestId"] for p in dana_list.json()["past"]] == [kept.json()["requestId"]]
    sam_list = await api.get("/v1/connection-requests", headers=sam_headers)
    assert [r["requestId"] for r in sam_list.json()["outgoing"]] == [dropped.json()["requestId"]]
    assert (await api.post(f"/v1/connection-requests/{kept.json()['requestId']}/hide", headers=keyed(maya_headers))).status_code == 204
    maya_list = await api.get("/v1/connection-requests", headers=maya_headers)
    assert maya_list.json()["past"] == []
    dana_list = await api.get("/v1/connection-requests", headers=dana_headers)
    assert [p["requestId"] for p in dana_list.json()["past"]] == [kept.json()["requestId"]]


async def test_declined_then_lapsed_leaves_past_for_receiver_only(api: httpx.AsyncClient, database: db.Db) -> None:
    (_maya, maya_headers), (dana, dana_headers) = await findable(api, "Maya"), await findable(api, "Dana")
    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    request_id = asked.json()["requestId"]
    assert (await api.post(f"/v1/connection-requests/{request_id}/decline", headers=keyed(dana_headers))).status_code == 204
    await db.db.query(
        "UPDATE connection_requests SET created_at = now() - interval '31 days', decided_at = now() - interval '60 days' WHERE id = $1",
        [request_id],
    )
    maya_list = await api.get("/v1/connection-requests", headers=maya_headers)
    assert maya_list.json()["outgoing"] == [] and maya_list.json()["past"] == []
    dana_list = await api.get("/v1/connection-requests", headers=dana_headers)
    assert dana_list.json()["incoming"] == []
    (entry,) = dana_list.json()["past"]
    assert entry["requestId"] == request_id and entry["status"] == "declined" and entry["direction"] == "incoming"


async def test_stranger_cannot_hide_and_unknown_ids_are_not_found(api: httpx.AsyncClient, database: db.Db) -> None:
    (_maya, maya_headers), (dana, dana_headers), (_sam, sam_headers) = (
        await findable(api, "Maya"),
        await findable(api, "Dana"),
        await findable(api, "Sam"),
    )
    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    request_id = asked.json()["requestId"]
    stranger = await api.post(f"/v1/connection-requests/{request_id}/hide", headers=keyed(sam_headers))
    assert stranger.status_code == 404, stranger.text[:200]
    missing = await api.post("/v1/connection-requests/crq_doesnotexist/hide", headers=keyed(maya_headers))
    assert missing.status_code == 404, missing.text[:200]
    dana_list = await api.get("/v1/connection-requests", headers=dana_headers)
    assert [r["requestId"] for r in dana_list.json()["incoming"]] == [request_id]


async def test_hide_does_not_change_the_request_row(api: httpx.AsyncClient, database: db.Db) -> None:
    (_maya, maya_headers), (dana, dana_headers) = await findable(api, "Maya"), await findable(api, "Dana")
    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"], "note": "buy now"})
    request_id = asked.json()["requestId"]
    assert (await api.post(f"/v1/connection-requests/{request_id}/hide", headers=keyed(dana_headers))).status_code == 204
    reported = await api.post(f"/v1/connection-requests/{request_id}/report", headers=keyed(dana_headers), json={"reason": "Selling"})
    assert reported.status_code == 204, reported.text[:200]
    rows = await db.db.query("SELECT status FROM connection_requests WHERE id = $1", [request_id])
    assert rows == [{"status": "declined"}]
