from app.domains.find.service.player_visibility import phone_of


def test_phone_queries_match_javascript() -> None:
    assert phone_of("1234567890 ") is not None
    assert phone_of("١٢٣٤٥٦٧٨٩٠12") is None
