from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed
from tests.world import junior


async def _import(api: httpx.AsyncClient, thead: dict, body: dict) -> httpx.Response:
    return await api.post("/v1/coach/client-invites", headers={**thead, "Idempotency-Key": uuid4().hex}, json=body, timeout=120.0)


async def _invites(api: httpx.AsyncClient, thead: dict) -> list:
    response = await api.get("/v1/coach/client-invites", headers=thead, timeout=120.0)
    assert response.status_code == 200, response.text[:200]
    return response.json()["items"]


async def _students(api: httpx.AsyncClient, thead: dict, archived: bool = False) -> list:
    response = await api.get("/v1/coach/clients" + ("?includeArchived=true" if archived else ""), headers=thead, timeout=120.0)
    assert response.status_code == 200, response.text[:200]
    return response.json()["items"]


async def _code(api: httpx.AsyncClient, thead: dict) -> str:
    page = await api.get("/v1/coach/invite-page", headers=thead, timeout=120.0)
    assert page.status_code == 200, page.text[:200]
    return page.json()["inviteUrl"].split("invite=")[-1]


async def test_import_saves_invites_only(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    existing, _ = await people.player("Maya Chen")
    [users_before] = await database.query("SELECT count(*)::int AS n FROM users")
    result = await _import(
        api,
        thead,
        {
            "contacts": [
                {"name": "Maya", "email": existing["email"]},
                {"name": "Sam Lee", "phone": "(415) 555-0199"},
                {"name": "No Contact"},
                {"name": "Bad Phone", "phone": "123"},
            ]
        },
    )
    assert result.status_code == 201, result.text[:300]
    assert result.json()["added"] == 2 and result.json()["duplicates"] == 0
    assert [f["name"] for f in result.json()["failed"]] == ["No Contact", "Bad Phone"]
    again = await _import(api, thead, {"contacts": [{"name": "Sam", "phone": "+14155550199"}]})
    assert again.json()["duplicates"] == 1
    assert await _students(api, thead) == []
    [users_after] = await database.query("SELECT count(*)::int AS n FROM users")
    assert users_after["n"] == users_before["n"]
    assert await database.query("SELECT 1 FROM notifications") == []
    assert [(i["name"], i["email"], i["phone"]) for i in await _invites(api, thead)] == [
        ("Maya", existing["email"], None),
        ("Sam Lee", None, "+14155550199"),
    ]


async def test_invite_becomes_client_on_join_or_book(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    maya, _ = await people.player("Maya Chen")
    sam, _ = await people.player("Sam Chen")
    assert (await _import(api, thead, {"contacts": [{"name": "Maya C", "email": maya["email"]}, {"name": "Sam L", "email": sam["email"]}]})).status_code == 201
    joined = await api.post(
        "/v1/me/coaches", headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"code": await _code(api, thead)}, timeout=120.0
    )
    assert joined.status_code == 201, joined.text[:300]
    session_id = await people.series(teacher, title="Clinic", capacity=4, priceCents=0, methods=[], audience="all")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(sam), json={"sessionId": session_id}, timeout=120.0)
    assert booked.status_code == 201, booked.text[:300]
    assert await _invites(api, thead) == []
    assert [c["playerName"] for c in await _students(api, thead)] == ["Maya Chen", "Sam Chen"]


async def test_coach_added_booking_needs_yes_notes_private(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    maya, _ = await people.player("Maya Chen")
    intro = await people.series(teacher, title="Intro", capacity=4, priceCents=0, methods=[], audience="all")
    first = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": intro}, timeout=120.0)
    assert first.status_code == 201, first.text[:300]
    paid_session = await people.series(teacher, title="Paid", capacity=4, priceCents=3000, methods=["cash"], audience="all", startDate=world.in_days(10))
    added = await api.post(
        f"/v1/coach/sessions/{paid_session}/players",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"playerId": maya["playerId"]},
        timeout=120.0,
    )
    assert added.status_code == 201, added.text[:300]
    [invite] = await database.query("SELECT id, status, payment_status AS payment FROM bookings WHERE session_id = $1", [paid_session])
    assert (invite["status"], invite["payment"]) == ("invited", "due")
    summary = await api.get("/v1/coach/money/summary", headers=thead, timeout=120.0)
    assert summary.json()["owedCents"] == 0
    accepted = await api.post(
        f"/v1/bookings/{invite['id']}/accept-invite",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"method": "cash"},
        timeout=120.0,
    )
    assert accepted.json()["confirmed"] == 1
    assert accepted.json()["checkoutUrl"] is None
    player_id = await people.player_id(maya["userId"])
    noted = await api.patch(f"/v1/coach/clients/{player_id}", headers=thead, json={"note": "Working on second serve"}, timeout=120.0)
    assert noted.status_code in (200, 204), noted.text[:300]
    assert (await _students(api, thead))[0]["notes"] == "Working on second serve"
    other, _ = await people.coach("Sam Okafor")
    foreign = await api.patch(f"/v1/coach/clients/{player_id}", headers=keyed(await on_the_phone(other)), json={"note": "x"}, timeout=120.0)
    assert foreign.status_code == 404, foreign.text[:200]
    archived = await api.patch(f"/v1/coach/clients/{player_id}", headers=thead, json={"status": "archived"}, timeout=120.0)
    assert archived.status_code in (200, 204), archived.text[:300]
    assert await _students(api, thead) == []
    assert len(await _students(api, thead, archived=True)) == 1


async def test_join_crew_for_self_or_junior(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    dave, _ = await people.player("Dave Kim")
    kid = await junior(dave, "Leo Kim", 2015)
    joined = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"code": await _code(api, thead), "playerId": kid["id"]},
        timeout=120.0,
    )
    assert joined.json() == {"providerName": "Alex Rivera", "invitedLessons": 0, "invitedEvents": 0}
    [row] = await _students(api, thead)
    assert (row["playerName"], row["junior"], row["contactName"]) == ("Leo Kim", True, "Dave Kim")
    stranger, _ = await people.player("Stranger Chen")
    refused = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(stranger)), "Idempotency-Key": uuid4().hex},
        json={"code": await _code(api, thead), "playerId": kid["id"]},
        timeout=120.0,
    )
    assert refused.status_code == 403, refused.text[:200]


async def test_import_parses_text_like_preview(api: httpx.AsyncClient) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    result = await _import(
        api,
        thead,
        {"text": "Name, Email, Phone\nMaya Chen, maya@example.com\nSam Lee\t(415) 555-0100\n\nJust A Name\nBad Email, nope@x\nBad Phone, 555-555-55555555"},
    )
    assert result.status_code == 201, result.text[:300]
    body = result.json()
    assert (body["added"], body["duplicates"], body["skipped"]) == (2, 0, ["Just A Name", "Bad Email, nope@x", "Bad Phone, 555-555-55555555"])
    assert [f["name"] for f in body["failed"]] == []
    assert [(i["name"], i["email"], i["phone"]) for i in await _invites(api, thead)] == [
        ("Maya Chen", "maya@example.com", None),
        ("Sam Lee", None, "+14155550100"),
    ]
    assert (await _import(api, thead, {"text": "Maya C, MAYA@example.com"})).json()["duplicates"] == 1


async def test_preview_saves_nothing(api: httpx.AsyncClient) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    text = "Name, Email\nMaya Chen, maya@example.com\nSam Lee\t(415) 555-0100\nJust A Name"
    preview = await api.post("/v1/coach/client-invites/preview", headers=thead, json={"text": text}, timeout=120.0)
    assert preview.json() == {
        "rows": [{"name": "Maya Chen", "email": "maya@example.com", "phone": None}, {"name": "Sam Lee", "email": None, "phone": "(415) 555-0100"}],
        "skipped": ["Just A Name"],
        "ready": 2,
        "repeated": 0,
        "already": 0,
    }
    assert await _invites(api, thead) == []
    assert (await api.post("/v1/coach/client-invites/preview", headers=thead, json={"text": ""}, timeout=120.0)).json() == {
        "rows": [],
        "skipped": [],
        "ready": 0,
        "repeated": 0,
        "already": 0,
    }
    player, _ = await people.player("Maya Chen")
    refused = await api.post("/v1/coach/client-invites/preview", headers=keyed(await on_the_phone(player)), json={"text": text}, timeout=120.0)
    assert refused.status_code == 403, refused.text[:200]


async def test_import_rejects_garbage(api: httpx.AsyncClient) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    bad = await _import(api, thead, {"text": "no contact here"})
    assert bad.status_code == 400, bad.text[:300]
    assert bad.json()["error"]["message"] == "Each line needs a name and an email or phone number."
    empty = await _import(api, thead, {"text": "  \n"})
    assert empty.status_code == 400, empty.text[:300]
    assert empty.json()["error"]["message"] == "Paste at least one contact."
    both = await _import(api, thead, {"text": "Maya, m@example.com", "contacts": [{"name": "Sam", "email": "s@example.com"}]})
    assert both.status_code == 422, both.text[:300]
    assert both.json()["error"]["message"] == "Send either contacts or text."
    neither = await _import(api, thead, {})
    assert neither.status_code == 422, neither.text[:300]
    assert neither.json()["error"]["message"] == "Send either contacts or text."


async def test_invite_carries_coach_link(api: httpx.AsyncClient) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    assert (await _import(api, thead, {"contacts": [{"name": "Maya Chen", "email": "maya@example.com"}]})).status_code == 201
    [invite] = await _invites(api, thead)
    code = await _code(api, thead)
    assert invite["subject"] == "Book with Alex Rivera"
    assert (
        invite["message"]
        == f"Hi Maya, it’s Alex Rivera. I’m using Vamoverse for lessons now. Book and pay here: http://localhost:3000/p/alex-rivera?invite={code}"
    )
