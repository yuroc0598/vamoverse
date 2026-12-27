from app.core import db
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import PostUpdateInput
from tests import world


async def _chat(database: db.Db) -> tuple:
    teacher = await world.coach("Alex Pay")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Pay")
    thread_id = await direct_thread(database, teacher["providerId"], parent["userId"])
    return teacher, parent, thread_id


async def _post(database: db.Db, teacher: dict, parent: dict, item: str, amount: str, key: str) -> None:
    payload: PostUpdateInput = {
        "kind": "payment_received",
        "eventKey": f"payment_received:bkg_pay_{key}:received",
        "actor": "coach",
        "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": parent["userId"]}},
        "params": {"family": "Dave", "item": item, "amount": amount, "coach": "Alex"},
        "subject": {"type": "booking", "id": f"bkg_pay_{key}"},
    }
    await post_update(database, payload)


async def _bodies(database: db.Db, thread_id: str) -> list[tuple]:
    rows = await database.query("SELECT audience, body FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread_id])
    return [(r["audience"], r["body"]) for r in rows]


async def test_payment_received_names_amount_and_item(database: db.Db) -> None:
    teacher, parent, thread_id = await _chat(database)
    await _post(database, teacher, parent, "Leo’s private lesson, Thu, Dec 3", "$35", "priv")
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, thread_id)
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "You got $35 from Dave for Leo’s private lesson, Thu, Dec 3."
    assert others_body == "Alex got your $35 for Leo’s private lesson, Thu, Dec 3."


async def test_payment_received_camp(database: db.Db) -> None:
    teacher, parent, thread_id = await _chat(database)
    await _post(database, teacher, parent, "Winter Junior Camp, Dec 21 and Dec 23", "$300", "camp")
    [(_a1, coach_body), (_a2, others_body)] = await _bodies(database, thread_id)
    assert coach_body == "You got $300 from Dave for Winter Junior Camp, Dec 21 and Dec 23."
    assert others_body == "Alex got your $300 for Winter Junior Camp, Dec 21 and Dec 23."


async def test_payment_received_opens_chat_once(database: db.Db) -> None:
    teacher = await world.coach("Alex Stranger")
    stranger = await world.player("Omar Stranger")
    assert teacher["providerId"] is not None
    await _post(database, teacher, stranger, "3.5 Doubles Clinic, Wed, Dec 2", "$40", "stranger")
    [thread] = await database.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'",
        [teacher["providerId"], stranger["userId"]],
    )
    assert await _bodies(database, thread["id"]) == [
        ("coach", "You got $40 from Dave for 3.5 Doubles Clinic, Wed, Dec 2."),
        ("others", "Alex got your $40 for 3.5 Doubles Clinic, Wed, Dec 2."),
    ]
    await _post(database, teacher, stranger, "3.5 Doubles Clinic, Wed, Dec 2", "$40", "stranger")
    assert len(await _bodies(database, thread["id"])) == 2


async def test_payment_received_after_block_posts_nothing(database: db.Db) -> None:
    teacher = await world.coach("Alex Blocked")
    stranger = await world.player("Omar Blocked")
    assert teacher["providerId"] is not None
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [stranger["userId"], teacher["userId"]])
    await _post(database, teacher, stranger, "3.5 Doubles Clinic, Wed, Dec 2", "$40", "blocked")
    assert (
        await database.query(
            "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'",
            [teacher["providerId"], stranger["userId"]],
        )
    ) == []
