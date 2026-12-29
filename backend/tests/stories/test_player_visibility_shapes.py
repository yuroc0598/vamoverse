from typing import Any, cast

from app.domains.find.service.player_visibility import player_target, role_of
from app.domains.find.types import PersonSearchRow


def test_role_of_offers_combos() -> None:
    assert role_of(cast(PersonSearchRow, {"offersCoaching": True, "offersHitting": True})) == "both"
    assert role_of(cast(PersonSearchRow, {"offersCoaching": True, "offersHitting": False})) == "coach"
    assert role_of(cast(PersonSearchRow, {"offersCoaching": False, "offersHitting": True})) == "hitter"
    assert role_of(cast(PersonSearchRow, {"offersCoaching": False, "offersHitting": False})) == "player"


def test_player_target_shapes() -> None:
    assert player_target(cast(PersonSearchRow, {"providerId": "pro_1", "slug": "alex", "userId": "usr_1"}))["kind"] == "provider"
    assert player_target(cast(PersonSearchRow, {"providerId": None, "slug": None, "userId": "usr_1"})) == cast(
        Any,
        {"kind": "adult", "slug": None, "userId": "usr_1", "href": "/players/usr_1"},
    )
