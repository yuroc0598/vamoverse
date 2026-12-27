from app.core import db
from app.domains.chat.service.inbox import list_threads
from app.domains.chat.service.sending import send_message
from app.domains.chat.service.thread_settings import move_thread_pin, pin_thread
from app.domains.chat.service.threads import direct_thread
from tests import world


async def test_pin_move_order_survives_class_collapse(database: db.Db) -> None:
    teacher = await world.coach("Coach Pin")
    first = await world.player("Fay Pin")
    second = await world.player("Sal Pin")
    assert teacher["providerId"] is not None
    older = await direct_thread(database, teacher["providerId"], first["userId"])
    newer = await direct_thread(database, teacher["providerId"], second["userId"])
    await send_message(database, teacher, older, "old news")
    await send_message(database, teacher, newer, "fresh news")
    await pin_thread(database, teacher, newer)
    await pin_thread(database, teacher, older)
    assert await move_thread_pin(database, teacher, older, newer) == {"moved": True}
    listed = await list_threads(database, teacher)
    pinned = [t["id"] for t in listed if t["pinned"]]
    assert pinned == [older, newer]
