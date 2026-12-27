from app.core import db
from app.domains.chat.service.invite_cards import assemble_invite_card, invite_cards_for


def _facts(**changes):
    facts = {
        "inviteId": "inv_1",
        "kind": "group",
        "title": "Cardio Tennis",
        "startsAt": "2026-12-04T18:00:00-08:00",
        "endsAt": "2026-12-04T19:00:00-08:00",
        "timezone": "America/Los_Angeles",
        "place": "Fremont Tennis Center",
        "priceCents": 2500,
        "invitedBy": "Alex Rivera",
        "forPlayer": {"playerId": "ply_maya", "name": "Maya Chen"},
        "answerBy": "2026-12-02T19:00:00-08:00",
        "state": "waiting",
        "allowed": ["accept", "decline"],
        "bookingId": "bkg_1",
        "registrationId": None,
    }
    facts.update(changes)
    return facts


async def test_family_sees_the_child_name() -> None:
    card = assemble_invite_card(_facts(), True)
    assert (card["forPlayer"], card["answerBy"], card["allowed"]) == (
        {"playerId": "ply_maya", "name": "Maya Chen"},
        "2026-12-02T19:00:00-08:00",
        ["accept", "decline"],
    )


async def test_others_see_no_child_name() -> None:
    card = assemble_invite_card(_facts(), False)
    assert card["forPlayer"] == {"playerId": "ply_maya", "name": None}


async def test_self_invite_has_no_player() -> None:
    card = assemble_invite_card(_facts(forPlayer=None), False)
    assert card["forPlayer"] is None


async def test_camp_days_pass_through() -> None:
    card = assemble_invite_card(_facts(kind="camp", days=[{"date": "2026-12-28", "label": "Mon, Dec 28"}]), True)
    assert card["days"] == [{"date": "2026-12-28", "label": "Mon, Dec 28"}]


async def test_loader_batch_scopes_per_invite(database: db.Db) -> None:
    async def load(_db: db.Db, _reader: str, refs: list[str]) -> dict:
        assert refs == ["inv_1", "inv_2"]
        return {"inv_1": _facts(), "inv_2": _facts(inviteId="inv_2", state="accepted", allowed=[], answerBy=None), "inv_9": _facts(inviteId="inv_9")}

    cards = await invite_cards_for(database, "usr_x", ["inv_1", "inv_2"], load, {"inv_1": True})
    assert set(cards) == {"inv_1", "inv_2"}
    assert (cards["inv_1"]["forPlayer"], cards["inv_2"]["forPlayer"]) == (
        {"playerId": "ply_maya", "name": "Maya Chen"},
        {"playerId": "ply_maya", "name": None},
    )
    assert (cards["inv_2"]["state"], cards["inv_2"]["allowed"], cards["inv_2"]["answerBy"]) == ("accepted", [], None)
