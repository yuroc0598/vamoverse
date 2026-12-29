import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, str]:
    teacher = await money.coach()
    group = await world.lesson(teacher, title="Saturday Match Play", kind="group", capacity=4, priceCents=3000, methods=["venmo"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    sarah = await world.player("Sarah Patel")
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [sarah["userId"]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(sarah)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    started = await api.post("/v1/threads", headers=keyed(await on_the_phone(sarah)), json={"userId": teacher["userId"]})
    assert started.status_code == 201, started.text[:200]
    return teacher, sarah, started.json()["threadId"]


async def _sent_buttons(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> tuple[str | None, str | None]:
    page = await api.get(f"/v1/threads/{thread_id}/messages", headers=keyed(await on_the_phone(viewer)))
    assert page.status_code == 200, page.text[:200]
    sent = [m for m in page.json()["messages"] if (m.get("update") or {}).get("kind") == "payment_sent"]
    assert len(sent) > 0
    last = sent[-1]["update"]
    action = (last.get("action") or {}).get("label")
    second = (last.get("secondAction") or {}).get("label")
    return action, second


async def _book_and_send(api: httpx.AsyncClient) -> tuple[dict, dict, str, str]:
    teacher, sarah, thread = await _world(api)
    [bid] = await _db.db.query("SELECT id FROM bookings WHERE provider_id = $1", [teacher["providerId"]])
    sent = await api.post(f"/v1/bookings/{bid['id']}/mark-sent", headers=keyed(await on_the_phone(sarah)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    return teacher, sarah, bid["id"], thread


async def test_claim_open_shows_got_it_and_remind(api: httpx.AsyncClient) -> None:
    teacher, _sarah, _bid, thread = await _book_and_send(api)
    assert await _sent_buttons(api, teacher, thread) == ("Got it", "Remind")


async def test_receipt_drops_to_view_payment(api: httpx.AsyncClient) -> None:
    teacher, _sarah, bid, thread = await _book_and_send(api)
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    assert await _sent_buttons(api, teacher, thread) == ("View payment", None)
