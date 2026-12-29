from app.domains.events.service import bracket


def test_bracket_math() -> None:
    assert bracket.next_power_of_two(4) == 4
    assert bracket.next_power_of_two(5) == 8
    assert bracket.seed_order(4) == [1, 4, 2, 3]
    entries = [{"id": f"e{i}", "name": f"P{i}"} for i in range(4)]
    pairs = bracket.first_round(entries)
    assert len(pairs) == 2
    assert {p[0]["id"] for p in pairs if p[0]} | {p[1]["id"] for p in pairs if p[1]} == {"e0", "e1", "e2", "e3"}
    rr = bracket.round_robin(entries)
    assert len(rr) == 3
    assert bracket.round_label("single_elimination", 2, 2) == "Final"
    assert bracket.round_label("single_elimination", 1, 2) == "Semifinal"
    assert bracket.round_label("round_robin", 1, 3) == "Round 1"


def test_bracket_labels_and_standings() -> None:
    assert bracket.round_label("single_elimination", 1, 4) == "Round of 16"
    assert bracket.score_label("completed", "a", [{"a": 6, "b": 4}, {"a": 3, "b": 6}], {"a": 10, "b": 7}) == "6-4 3-6 [10-7]"
    assert bracket.score_label("completed", "b", [{"a": 6, "b": 4}], None) == "4-6"
    assert bracket.score_label("completed", "b", [{"a": 6, "b": 7}], {"a": 5, "b": 10}) == "7-6 [10-5]"
    assert bracket.score_label("walkover", "a", None, None) == "W/O"
    table = bracket.standings(
        ["p1", "p2", "p3"],
        [
            {"a": "p1", "b": "p2", "winner": "a", "sets": [{"a": 6, "b": 3}], "matchTiebreak": None},
            {"a": "p1", "b": "p3", "winner": "b", "sets": [{"a": 4, "b": 6}], "matchTiebreak": {"a": 7, "b": 10}},
            {"a": "p9", "b": "p2", "winner": "a", "sets": [], "matchTiebreak": None},
        ],
    )
    assert [r["key"] for r in table] == ["p3", "p1", "p2"]
