from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _pair_with_copy(api: httpx.AsyncClient):
    teacher = await world.coach("Coach Cast")
    family = await world.player("Pam Cast")
    coach, phone = await on_the_phone(teacher), await on_the_phone(family)
    opened = await api.post(THREADS, headers=_new(coach), json={"userId": family["userId"]})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    said = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(coach), json={"body": "hello all"})
    assert said.status_code == 201, said.text[:200]
    message_id = said.json()["id"]
    await db.db.query(
        "INSERT INTO coach_broadcasts (id, provider_id, sender_user_id, body, mode, thread_id) VALUES ($1, $2, $3, $4, 'private', NULL)",
        ["bca_1", teacher["providerId"], teacher["userId"], "hello all"],
    )
    await db.db.query(
        "INSERT INTO coach_broadcast_deliveries (broadcast_id, user_id, thread_id, message_id, state) VALUES ($1, $2, $3, $4, 'sent')",
        ["bca_1", family["userId"], thread_id, message_id],
    )
    return teacher, family, coach, phone, thread_id, message_id


async def test_private_copy_carries_broadcast_sender_only(api: httpx.AsyncClient) -> None:
    _teacher, _family, coach, phone, thread_id, message_id = await _pair_with_copy(api)
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=_new(coach))
    assert seen.status_code == 200, seen.text[:200]
    [mine] = [m for m in seen.json()["messages"] if m["id"] == message_id]
    assert mine["broadcast"] == {"id": "bca_1", "deleted": False, "current": True}
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=phone)
    assert seen.status_code == 200, seen.text[:200]
    [theirs] = [m for m in seen.json()["messages"] if m["id"] == message_id]
    assert theirs["broadcast"] is None


async def test_private_copy_edit_and_delete_refused(api: httpx.AsyncClient) -> None:
    _teacher, _family, coach, _phone, thread_id, message_id = await _pair_with_copy(api)
    edit = await api.patch(f"{THREADS}/{thread_id}/messages/{message_id}", headers=_new(coach), json={"body": "changed"})
    assert refusal(edit) == (409, "conflict", "broadcast_delivery")
    gone = await api.delete(f"{THREADS}/{thread_id}/messages/{message_id}", headers=_new(coach))
    assert refusal(gone) == (409, "conflict", "broadcast_delivery")


async def test_copy_of_deleted_broadcast_can_be_deleted(api: httpx.AsyncClient) -> None:
    _teacher, _family, coach, _phone, thread_id, message_id = await _pair_with_copy(api)
    await db.db.query("UPDATE coach_broadcasts SET deleted_at = now() WHERE id = $1", ["bca_1"])
    gone = await api.delete(f"{THREADS}/{thread_id}/messages/{message_id}", headers=_new(coach))
    assert gone.status_code == 200, gone.text[:200]
    assert gone.json()["deleted"] is True


async def test_group_message_edit_and_delete_propagate(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Cast")
    family = await world.player("Pam Cast")
    coach = await on_the_phone(teacher)
    phone = await on_the_phone(family)
    first = await api.post("/v1/follows", headers=_new(coach), json={"userId": family["userId"]})
    assert first.status_code in (200, 201), first.text[:200]
    back = await api.post("/v1/follows", headers=_new(phone), json={"userId": teacher["userId"]})
    assert back.status_code in (200, 201), back.text[:200]
    made = await api.post(f"{THREADS}/groups", headers=_new(coach), json={"name": "All students", "userIds": [family["userId"]]})
    assert made.status_code == 201, made.text[:200]
    thread_id = made.json()["threadId"]
    said = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(coach), json={"body": "hello all"})
    assert said.status_code == 201, said.text[:200]
    message_id = said.json()["id"]
    await db.db.query(
        "INSERT INTO coach_broadcasts (id, provider_id, sender_user_id, body, mode, thread_id) VALUES ($1, $2, $3, $4, 'group', $5)",
        ["bca_2", teacher["providerId"], teacher["userId"], "hello all", thread_id],
    )
    await db.db.query(
        "INSERT INTO coach_broadcast_deliveries (broadcast_id, user_id, thread_id, message_id, state) VALUES ($1, $2, $3, $4, 'sent')",
        ["bca_2", family["userId"], thread_id, message_id],
    )
    edit = await api.patch(f"{THREADS}/{thread_id}/messages/{message_id}", headers=_new(coach), json={"body": "hello everyone"})
    assert edit.status_code == 200, edit.text[:200]
    [row] = await db.db.query("SELECT body FROM coach_broadcasts WHERE id = $1", ["bca_2"])
    assert row["body"] == "hello everyone"
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=_new(coach))
    [mine] = [m for m in seen.json()["messages"] if m["id"] == message_id]
    assert mine["broadcast"] == {"id": "bca_2", "deleted": False, "current": True}
    gone = await api.delete(f"{THREADS}/{thread_id}/messages/{message_id}", headers=_new(coach))
    assert gone.status_code == 200, gone.text[:200]
    [row] = await db.db.query("SELECT deleted_at FROM coach_broadcasts WHERE id = $1", ["bca_2"])
    assert row["deleted_at"] is not None
