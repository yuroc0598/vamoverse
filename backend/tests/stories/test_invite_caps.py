from uuid import uuid4

import httpx

from app.core import db
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _import(api: httpx.AsyncClient, thead: dict, body: dict) -> httpx.Response:
    return await api.post("/v1/coach/client-invites", headers={**thead, "Idempotency-Key": uuid4().hex}, json=body, timeout=120.0)


async def _fill_pending(database: db.Db, provider_id: str, n: int = 2000) -> None:
    await database.query(
        "INSERT INTO client_invites (id, provider_id, name, phone)"
        " SELECT 'cap_' || g, $1, 'Cap', '+1425555' || lpad(g::text, 4, '0') FROM generate_series(1, $2) g",
        [provider_id, n],
    )


async def test_import_refuses_over_pending_cap(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    await _fill_pending(database, teacher["providerId"])
    result = await _import(api, thead, {"contacts": [{"name": "Sam", "phone": "+14155550199"}]})
    assert result.status_code == 409, result.text[:300]
    assert "2000 pending invites" in result.json()["error"]["message"]


async def test_text_invites_refuse_over_pending_cap(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    await _fill_pending(database, teacher["providerId"])
    result = await api.post(
        "/v1/coach/text-invites",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"people": [{"name": "Jo", "phone": "+14155550199"}]},
        timeout=120.0,
    )
    assert result.status_code == 409, result.text[:300]
    assert "2000 pending invites" in result.json()["error"]["message"]


async def test_import_text_over_row_cap(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    text = "\n".join(f"Person {i}, +1415555{i:04d}" for i in range(501))
    result = await _import(api, thead, {"text": text})
    assert result.status_code == 400, result.text[:300]
    assert result.json()["error"]["message"] == "Import up to 500 contacts at a time."


async def test_import_text_with_only_unvalidatable_rows_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    result = await _import(api, thead, {"text": "N 123456789012345678901234567890123"})
    assert result.status_code == 400, result.text[:300]
    assert result.json()["error"]["message"] == "Each line needs a name and an email or phone number."
