from app.domains.students.service.picker_display import picker_rating_numbers


def test_blank_and_unexpected_ratings() -> None:
    assert picker_rating_numbers({"ntrp": "", "utrSingles": "  "}) == {"ntrp": 0.0, "utr": 0.0}
    assert picker_rating_numbers({"ntrp": ["3.5"], "utrSingles": {"v": 7}}) == {"ntrp": None, "utr": None}
    assert picker_rating_numbers({"ntrp": "3.5", "utrSingles": False}) == {"ntrp": 3.5, "utr": 0.0}
