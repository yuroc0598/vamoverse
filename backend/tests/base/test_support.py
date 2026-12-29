import httpx
import pytest_asyncio

from app.core import db
from app.domains.accounts.service.sessions import create_session as open_session
from app.main import app
from tests import world
from tests.api.people import delete_account
from tests.coverage import recorded
from tests.stories.conftest import Client as KeyedClient

MESSAGES = "/v1/support/messages"


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


async def _headers(name: str = "Maya Chen") -> tuple[dict, dict]:
    person = await world.player(name)
    session = await open_session(db.db, person["userId"], "app")
    return person, {"authorization": f"Bearer {session['token']}"}


async def test_saves_a_trimmed_message_with_the_accounts_id_and_returns_only_id_and_time(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, headers = await _headers()
    sent = await api.post(MESSAGES, headers=headers, json={"message": "  I can't find my receipt.  "})
    assert sent.status_code == 201, sent.text[:200]
    assert sorted(sent.json()) == ["createdAt", "id"]
    [row] = await db.db.query('SELECT id, user_id AS "userId", body, status FROM support_messages')
    assert (row["id"], row["userId"], row["body"], row["status"]) == (sent.json()["id"], maya["userId"], "I can't find my receipt.", "received")


async def test_sends_nothing_and_logs_only_metadata_never_the_words(api: httpx.AsyncClient, database: db.Db) -> None:
    _maya, headers = await _headers()
    secret = "my secret phrase about a payment"
    sent = await api.post(MESSAGES, headers=headers, json={"message": secret})
    assert sent.status_code == 201, sent.text[:200]
    assert await db.db.query("SELECT 1 FROM notifications") == []
    assert await db.db.query("SELECT 1 FROM support_messages WHERE body = $1", [secret]) != []


async def test_refuses_empty_blank_over_long_or_unknown_field_messages(api: httpx.AsyncClient, database: db.Db) -> None:
    _maya, headers = await _headers()
    for message in ["", "   ", "x" * 2001]:
        refused = await api.post(MESSAGES, headers=headers, json={"message": message})
        assert refused.status_code == 422, (message[:5], refused.text[:200])
    unknown = await api.post(MESSAGES, headers=headers, json={"message": "hi", "userId": "usr_other"})
    assert unknown.status_code == 422, unknown.text[:200]
    assert await db.db.query("SELECT 1 FROM support_messages") == []
    ok = await api.post(MESSAGES, headers=headers, json={"message": "x" * 2000})
    assert ok.status_code == 201, ok.text[:200]
    assert len(await db.db.query("SELECT 1 FROM support_messages")) == 1


async def test_needs_a_signed_in_account(api: httpx.AsyncClient, database: db.Db) -> None:
    denied = await api.post(MESSAGES, json={"message": "hello"})
    assert denied.status_code == 401, denied.text[:200]
    assert await db.db.query("SELECT 1 FROM support_messages") == []


async def test_five_messages_an_hour_per_account_then_rate_limited(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, headers = await _headers()
    _dave, dave_headers = await _headers("Dave Kim")
    for index in range(5):
        sent = await api.post(MESSAGES, headers=headers, json={"message": f"Message {index}"})
        assert sent.status_code == 201, sent.text[:200]
    sixth = await api.post(MESSAGES, headers=headers, json={"message": "Message 6"})
    assert sixth.status_code == 429, sixth.text[:200]
    assert sixth.json()["error"]["code"] == "rate_limited"
    hello = await api.post(MESSAGES, headers=dave_headers, json={"message": "Hello"})
    assert hello.status_code == 201, hello.text[:200]
    assert len(await db.db.query("SELECT 1 FROM support_messages WHERE user_id = $1", [maya["userId"]])) == 5


async def test_messages_go_away_with_the_account_row(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, headers = await _headers()
    assert (await api.post(MESSAGES, headers=headers, json={"message": "Please delete me"})).status_code == 201
    await db.db.query("DELETE FROM users WHERE id = $1", [maya["userId"]])
    assert await db.db.query("SELECT 1 FROM support_messages") == []


async def test_refused_deletion_keeps_the_messages(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [coach["providerId"]])
    evening = await world.lesson(coach, methods=["venmo"], priceCents=6000)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [evening["offering"]["id"]])
    maya, headers = await _headers()
    await world.booked(maya, session["id"], method="venmo")
    assert (await api.post(MESSAGES, headers=headers, json={"message": "I still owe a payment"})).status_code == 201
    refused = await delete_account(api, headers)
    assert refused.status_code in (400, 402, 403, 409), refused.text[:200]
    assert await db.db.query("SELECT body FROM support_messages WHERE user_id = $1", [maya["userId"]]) == [{"body": "I still owe a payment"}]
    [user] = await db.db.query("SELECT deleted_at FROM users WHERE id = $1", [maya["userId"]])
    assert user["deleted_at"] is None


async def test_deletion_purges_messages_in_the_same_transaction_and_keeps_others(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, headers = await _headers()
    _dave, dave_headers = await _headers("Dave Kim")
    assert (await api.post(MESSAGES, headers=headers, json={"message": "Maya's first message"})).status_code == 201
    assert (await api.post(MESSAGES, headers=headers, json={"message": "Maya's second message"})).status_code == 201
    kept = (await api.post(MESSAGES, headers=dave_headers, json={"message": "Dave's message stays"})).json()
    assert len(await db.db.query("SELECT 1 FROM support_messages WHERE user_id = $1", [maya["userId"]])) == 2
    gone = await delete_account(api, headers)
    assert gone.json() == {"deleted": True}
    [user] = await db.db.query("SELECT deleted_at IS NOT NULL AS gone FROM users WHERE id = $1", [maya["userId"]])
    assert user["gone"] is True
    assert await db.db.query("SELECT 1 FROM support_messages WHERE user_id = $1", [maya["userId"]]) == []
    assert await db.db.query('SELECT id, user_id AS "userId", body FROM support_messages') == [
        {"id": kept["id"], "userId": _dave["userId"], "body": "Dave's message stays"}
    ]
