from app.domains.find.service.player_visibility import email_of, phone_digits_of, phone_of, player_target, role_of


def test_email_of() -> None:
    assert email_of("A@B.com") == "a@b.com"
    assert email_of(" a@b.co ") == "a@b.co"
    assert email_of("bad") is None
    assert email_of("@b.com") is None
    assert email_of("a@b") is None


def test_phone_digits_of() -> None:
    assert phone_digits_of("415") == "415"
    assert phone_digits_of("(415) 555-1234") == "4155551234"
    assert phone_digits_of("41") is None
    assert phone_digits_of("abc") is None


def test_phone_of_rejects() -> None:
    assert phone_of("hello") is None
    assert phone_of("123") is None


def test_role_of() -> None:
    assert role_of({"offersCoaching": True, "offersHitting": True}) == "both"
    assert role_of({"offersCoaching": True, "offersHitting": None}) == "coach"
    assert role_of({"offersCoaching": None, "offersHitting": True}) == "hitter"
    assert role_of({"offersCoaching": False, "offersHitting": False}) == "player"


def test_player_target() -> None:
    assert player_target({"userId": "u1", "slug": "s", "providerId": "p"}) == {
        "kind": "provider",
        "slug": "s",
        "userId": None,
        "href": "/p/s",
    }
    assert player_target({"userId": "u2", "slug": None, "providerId": "p"}) == {
        "kind": "adult",
        "slug": None,
        "userId": "u2",
        "href": "/players/u2",
    }
    assert player_target({"userId": "u3", "slug": "s", "providerId": None}) == {
        "kind": "adult",
        "slug": None,
        "userId": "u3",
        "href": "/players/u3",
    }
