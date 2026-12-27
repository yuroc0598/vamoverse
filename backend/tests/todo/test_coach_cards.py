from app.core import db
from app.domains.todo.service import coach_cards


async def test_waiting_card_skips_vanished_session(database: db.Db) -> None:
    w = {"id": "bkg_missing", "playerName": "Waiter", "photoUrl": None, "sessionId": "ses_missing"}
    assert await coach_cards.waiting_card(database, w, {}) is None
