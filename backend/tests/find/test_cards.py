from app.domains.find.service.cards import count, price_text, role_label, type_text


def test_count() -> None:
    assert count("{n} spot left|{n} spots left", 1) == "1 spot left"
    assert count("{n} spot left|{n} spots left", 3) == "3 spots left"
    assert count("{n} day|{n} days", 2) == "2 days"


def test_price_text() -> None:
    assert price_text(4000) == "$40"
    assert price_text(0) == "Free"


def test_role_label() -> None:
    assert role_label({"offersCoaching": True, "offersHitting": True}) == "Coach · Paid hitting"
    assert role_label({"offersCoaching": True, "offersHitting": False}) == "Coach"
    assert role_label({"offersCoaching": False, "offersHitting": True}) == "Paid hitting"


def test_type_text() -> None:
    assert type_text("tournament", None, False, None) == "Tournament"
    assert type_text("camp", None, False, 3) == "Camp · 3 days"
    assert type_text("camp", None, False, None) == "Camp"
    assert type_text("hitting", None, False, None) == "Paid hitting · 1 player"
    assert type_text("private", None, False, None) == "Private lesson · 1 player"
    assert type_text("group", 2, True, None) == "Group lesson · weekly · 2 players"
    assert type_text("group", 6, False, None) == "Group lesson · up to 6 players"
    assert type_text("group", None, False, None) == "Group lesson · up to 6 players"
