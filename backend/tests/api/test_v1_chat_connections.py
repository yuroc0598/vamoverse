from uuid import uuid4

import httpx

from tests import world
from tests.api.people import on_the_phone

REQUESTS = "/v1/connection-requests"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_ask_list_and_accept(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    player = await world.player()
    asked = await api.post(REQUESTS, headers=_new(await on_the_phone(player)), json={"userId": coach["userId"], "note": "  "})
    assert (asked.status_code, asked.json()["state"]) == (201, "sent")
    seen = await api.get(REQUESTS, headers=await on_the_phone(coach))
    incoming = seen.json()["incoming"]
    assert (seen.status_code, len(incoming), incoming[0]["person"]["name"]) == (200, 1, player["displayName"])
    accepted = await api.post(f"{REQUESTS}/{asked.json()['requestId']}/accept", headers=_new(await on_the_phone(coach)))
    assert (accepted.status_code, accepted.json()["threadId"][:4]) == (201, "cnv_")


async def test_decline_block_report_and_hide(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    first = await world.player("Ava")
    asked = (await api.post(REQUESTS, headers=_new(await on_the_phone(first)), json={"userId": coach["userId"]})).json()
    coach_phone = await on_the_phone(coach)
    declined = await api.post(f"{REQUESTS}/{asked['requestId']}/decline", headers=_new(coach_phone))
    assert declined.status_code == 204
    second = await world.player("Mia")
    asked = (await api.post(REQUESTS, headers=_new(await on_the_phone(second)), json={"userId": coach["userId"]})).json()
    blocked = await api.post(f"{REQUESTS}/{asked['requestId']}/block", headers=_new(coach_phone))
    assert blocked.status_code == 204
    third = await world.player("Zoe")
    asked = (await api.post(REQUESTS, headers=_new(await on_the_phone(third)), json={"userId": coach["userId"]})).json()
    reported = await api.post(f"{REQUESTS}/{asked['requestId']}/report", headers=_new(coach_phone), json={"reason": "spam"})
    assert reported.status_code == 204
    hidden = await api.post(f"{REQUESTS}/{asked['requestId']}/hide", headers=_new(coach_phone))
    assert hidden.status_code == 204
    assert (await api.post(f"{REQUESTS}/crq_nothing/accept", headers=_new(coach_phone))).status_code == 404


async def test_qr_mine_preview_and_connect(api: httpx.AsyncClient) -> None:
    phone = await on_the_phone(await world.player())
    mine = await api.get("/v1/qr", headers=phone)
    assert (mine.status_code, mine.json()["eligible"]) == (200, True)
    assert (await api.post("/v1/qr/resolve", headers=phone, json={"code": "bogus"})).json() == {"available": False}
    joined = await api.post("/v1/qr/connect", headers=_new(phone), json={"code": "bogus"})
    assert (joined.status_code, joined.json()) == (201, {"available": False})
