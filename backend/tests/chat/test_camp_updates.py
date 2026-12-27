from app.core import db
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from tests import world


async def _direct(database: db.Db) -> tuple:
    teacher = await world.coach("Coach Camp")
    family = await world.player("Pam Camp")
    provider_id = teacher["providerId"]
    assert provider_id is not None
    thread_id = await direct_thread(database, provider_id, family["userId"])
    await database.query(
        "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT DO NOTHING",
        [thread_id, teacher["userId"], family["userId"]],
    )
    return teacher, family, thread_id


def _post(teacher, family):
    return {
        "kind": "camp_cancelled",
        "eventKey": "camp_cancelled:evr_9:cmp_1",
        "actor": "coach",
        "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
        "params": {"camp": "Summer Smash"},
        "subject": {"type": "registration", "id": "evr_9"},
    }


async def test_camp_cancelled_posts_both_lines(database: db.Db) -> None:
    teacher, family, thread_id = await _direct(database)
    out = await post_update(database, _post(teacher, family))
    assert out == {"posted": ["coach", "others"], "skipped": None}
    rows = await database.query("SELECT audience, body FROM messages WHERE conversation_id = $1 ORDER BY audience", [thread_id])
    assert [(r["audience"], r["body"]) for r in rows] == [
        ("coach", "Summer Smash was cancelled. No days remain."),
        ("others", "Summer Smash was cancelled. No days remain."),
    ]


async def test_camp_cancelled_replay_posts_nothing(database: db.Db) -> None:
    teacher, family, thread_id = await _direct(database)
    await post_update(database, _post(teacher, family))
    out = await post_update(database, _post(teacher, family))
    assert out["posted"] == []
    rows = await database.query("SELECT count(*) AS n FROM messages WHERE conversation_id = $1", [thread_id])
    assert rows == [{"n": 2}]
