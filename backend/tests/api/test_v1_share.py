import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_text_list_resend_remove(api: httpx.AsyncClient) -> None:
    me = await world.player("Shara Sender")
    headers = {**(await on_the_phone(me)), "Idempotency-Key": "share-first"}
    sent = (await api.post("/v1/share/text-invites", headers=headers, json={"phone": "(415) 555-0101"})).json()
    assert sent["texted"] == 1
    assert sent["phoneText"] == "(415) 555-0101"
    listed = (await api.get("/v1/share/text-invites", headers=headers)).json()["invites"]
    assert [(i["phone"], i["status"]) for i in listed] == [("+14155550101", "sent")]
    assert listed[0]["sentAt"] is not None
    again = (await api.post(f"/v1/share/text-invites/{sent['shareTextId']}/resend", headers={**headers, "Idempotency-Key": "share-again"})).json()
    assert again["texted"] == 2
    assert (await api.delete(f"/v1/share/text-invites/{sent['shareTextId']}", headers=headers)).status_code == 204
    assert (await api.get("/v1/share/text-invites", headers=headers)).json() == {"invites": []}


async def test_imported_email_row_lists_without_phone(api: httpx.AsyncClient, monkeypatch) -> None:
    from app.domains.accounts.service import share as share_service

    sent: list[dict] = []

    async def _record(email: dict) -> None:
        sent.append(email)

    monkeypatch.setattr(share_service, "send_email", _record)
    coach = await world.coach("Shara Importer")
    headers = await on_the_phone(coach)
    added = await api.post(
        "/v1/coach/client-invites",
        headers={**headers, "Idempotency-Key": "share-email-import"},
        json={"contacts": [{"name": "Em Em", "email": "em@example.com"}]},
    )
    assert added.status_code == 201
    [row] = (await api.get("/v1/share/text-invites", headers=headers)).json()["invites"]
    assert (row["name"], row["phone"], row["email"], row["status"]) == ("Em Em", None, "em@example.com", "notSent")
    send = await api.post(f"/v1/share/text-invites/{row['id']}/resend", headers={**headers, "Idempotency-Key": "share-email-send"})
    assert (send.status_code, send.json()) == (200, {"texted": 1})
    assert [e["to"] for e in sent] == ["em@example.com"]
    [again] = (await api.get("/v1/share/text-invites", headers=headers)).json()["invites"]
    assert (again["status"], again["sentAt"] is not None) == ("sent", True)
    assert (await api.delete(f"/v1/share/text-invites/{row['id']}", headers=headers)).status_code == 204
    assert (await api.get("/v1/share/text-invites", headers=headers)).json() == {"invites": []}


async def test_bad_and_taken_numbers(api: httpx.AsyncClient) -> None:
    me = await world.player("Shara Two")
    other = await world.player("Joined Jo")
    headers = {**(await on_the_phone(me)), "Idempotency-Key": "share-bad"}
    assert (await api.post("/v1/share/text-invites", headers=headers, json={"phone": "123"})).status_code == 422
    [row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [other["userId"]])
    answer = await api.post("/v1/share/text-invites", headers={**headers, "Idempotency-Key": "share-joined"}, json={"phone": row["phone"]})
    assert (answer.status_code, answer.json()["error"]["details"]["reason"]) == (409, "already_joined")
    first = await api.post("/v1/share/text-invites", headers={**headers, "Idempotency-Key": "share-dup"}, json={"phone": "4155550102"})
    assert first.status_code == 201
    dup = await api.post("/v1/share/text-invites", headers={**headers, "Idempotency-Key": "share-dup2"}, json={"phone": "+14155550102"})
    assert (dup.status_code, dup.json()["error"]["details"]["reason"]) == (409, "already_texted")


async def test_coach_sees_imported_contacts_as_not_sent(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Shares")
    await db.db.query(
        "INSERT INTO client_invites (id, provider_id, name, phone) VALUES ($1, $2, $3, $4)",
        ["inv_imported1", coach["providerId"], "Imported Ian", "+14155550103"],
    )
    headers = await on_the_phone(coach)
    listed = (await api.get("/v1/share/text-invites", headers=headers)).json()["invites"]
    assert [(i["name"], i["phone"], i["status"], i["sentAt"]) for i in listed] == [("Imported Ian", "+14155550103", "notSent", None)]
    sent = await api.post(f"/v1/share/text-invites/{listed[0]['id']}/resend", headers={**headers, "Idempotency-Key": "share-ci-resend"})
    assert (sent.status_code, sent.json()["texted"]) == (200, 1)
    relisted = (await api.get("/v1/share/text-invites", headers=headers)).json()["invites"]
    assert [(i["status"], i["sentAt"] is not None) for i in relisted] == [("sent", True)]
    stranger = await on_the_phone(await world.coach("Coach Stranger"))
    assert (await api.post(f"/v1/share/text-invites/{listed[0]['id']}/resend", headers={**stranger, "Idempotency-Key": "share-ci-other"})).status_code == 404
    assert (await api.delete(f"/v1/share/text-invites/{listed[0]['id']}", headers=stranger)).status_code == 404
    assert (await api.delete(f"/v1/share/text-invites/{listed[0]['id']}", headers=headers)).status_code == 204
    assert (await api.get("/v1/share/text-invites", headers=headers)).json() == {"invites": []}


async def test_qr_code_is_stable_and_coaches_have_one(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Stable")
    headers = await on_the_phone(coach)
    first = (await api.get("/v1/qr", headers=headers)).json()
    second = (await api.get("/v1/qr", headers=headers)).json()
    assert first["eligible"] is True and first["code"] == second["code"] and first["path"] == f"/q/{first['code']}"


async def test_old_sealed_codes_still_resolve(api: httpx.AsyncClient) -> None:
    from app.domains.connections.service.qr_code import seal_adult_qr

    owner = await world.player("Old Owner")
    scanner = await on_the_phone(await world.player("New Scanner"))
    code = seal_adult_qr(owner["userId"])
    assert code is not None
    answer = await api.post("/v1/qr/resolve", headers=scanner, json={"code": code})
    assert (answer.json()["available"], answer.json()["name"]) == (True, owner["displayName"])
