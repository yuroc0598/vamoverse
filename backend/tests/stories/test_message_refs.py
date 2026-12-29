import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _self(person: dict) -> str:
    mine = {"id": await people.player_id(person["userId"])}
    return mine["id"]


async def _ref(api: httpx.AsyncClient) -> tuple[dict, str]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    person = await world.player("Pat Parent")
    mine = await on_the_phone(person)
    made = await api.post("/v1/bookings", headers=mine, json={"sessionId": session["id"], "playerIds": [await _self(person)], "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    ledger = await api.get("/v1/money/ledger", headers=mine, params={"messageRefs": "true"})
    assert ledger.status_code == 200, ledger.text[:200]
    refs = [row["messageRef"] for row in ledger.json()["pending"] if row.get("messageRef")]
    assert refs, "a pending row carries a message ref"
    return person, refs[0]


async def test_tampered_ref_starts_nothing(api: httpx.AsyncClient) -> None:
    person, ref = await _ref(api)
    bad = await api.post("/v1/money/messages", headers=await on_the_phone(person), json={"messageRef": ref[:-2] + ("AA" if not ref.endswith("AA") else "BB")})
    assert bad.status_code == 404, bad.text[:200]


async def test_foreign_account_ref_starts_nothing(api: httpx.AsyncClient) -> None:
    _, ref = await _ref(api)
    stranger = await on_the_phone(await world.player("Sam Stranger"))
    bad = await api.post("/v1/money/messages", headers=stranger, json={"messageRef": ref})
    assert bad.status_code == 404, bad.text[:200]


async def test_good_ref_opens_one_conversation(api: httpx.AsyncClient) -> None:
    person, ref = await _ref(api)
    said = await api.post("/v1/money/messages", headers=await on_the_phone(person), json={"messageRef": ref})
    assert said.status_code == 200, said.text[:200]
    assert said.json()["threadId"]
    again = await api.post("/v1/money/messages", headers=await on_the_phone(person), json={"messageRef": ref})
    assert again.json()["threadId"] == said.json()["threadId"]
