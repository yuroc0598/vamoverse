from typing import Any

from app.domains.events.service.bracket import first_round, next_power_of_two, round_label, round_robin, score_label, seed_order, standings


def entry(n: int) -> dict[str, Any]:
    return {"key": str(n), "names": [str(n)], "ratings": [], "tiers": [], "seedRating": None, "seed": n}


def test_seeds_meet_late_for_every_size() -> None:
    assert seed_order(8) == [1, 8, 4, 5, 2, 7, 3, 6]
    for n in range(2, 129):
        size = next_power_of_two(n)
        assert size >= n > size // 2
        pairs = first_round([entry(i) for i in range(1, n + 1)])
        assert len(pairs) == size // 2
        flat = [e for pair in pairs for e in pair]
        assert sorted(int(e["key"]) for e in flat if e is not None) == list(range(1, n + 1))
        byes = [(a, b) for a, b in pairs if a is None or b is None]
        assert len(byes) == size - n
        for a, b in byes:
            assert int((a or b)["key"]) <= size - n
        assert not any(a is None and b is None for a, b in pairs)
        half = flat[: size // 2]
        assert ("1" in [e["key"] if e else None for e in half]) != ("2" in [e["key"] if e else None for e in half])


def test_round_robin_everyone_plays_everyone() -> None:
    for n in (2, 3, 4, 5, 6, 7, 8):
        rounds = round_robin([entry(i) for i in range(n)])
        assert len(rounds) == (n if n % 2 else n - 1)
        seen: set[str] = set()
        for matches in rounds:
            flat = [e for pair in matches for e in pair]
            assert len({e["key"] for e in flat}) == len(flat)
            for a, b in matches:
                seen.add("-".join(sorted([a["key"], b["key"]])))
        assert len(seen) == (n * (n - 1)) // 2


def test_round_and_score_labels() -> None:
    assert [round_label("single_elimination", r, 4) for r in (1, 2, 3, 4)] == ["Round of 16", "Quarterfinal", "Semifinal", "Final"]
    assert round_label("round_robin", 2, 5) == "Round 2"
    assert score_label("completed", "a", [{"a": 6, "b": 4}, {"a": 3, "b": 6}], {"a": 10, "b": 8}) == "6-4 3-6 [10-8]"
    assert score_label("completed", "b", [{"a": 6, "b": 7, "tiebreak": 5}, {"a": 3, "b": 6}], None) == "7-6(5) 6-3"
    assert score_label("retired", "a", [{"a": 6, "b": 2}, {"a": 3, "b": 1}], None) == "6-2 3-1 ret."
    assert score_label("walkover", "b", None, None) == "W/O"
    assert score_label("default", "a", None, None) == "Def."
    assert score_label("bye", "a", None, None) == "Bye"
    assert score_label(None, None, None, None) is None


def won(a: str, b: str, sets: list[list[int]]) -> dict[str, Any]:
    return {"a": a, "b": b, "winner": "a", "sets": [{"a": x, "b": y} for x, y in sets], "matchTiebreak": None}


def test_standings_wins_head_to_head_sets_games() -> None:
    three = standings(["A", "B", "C"], [won("A", "B", [[6, 0], [6, 0]]), won("B", "C", [[6, 4], [4, 6], [6, 4]]), won("C", "A", [[7, 5], [7, 5]])])
    assert [s["key"] for s in three] == ["C", "A", "B"]
    four = standings(
        ["A", "B", "C", "D"],
        [
            won("B", "A", [[7, 6], [4, 6], [7, 6]]),
            won("A", "C", [[6, 0], [6, 0]]),
            won("A", "D", [[6, 0], [6, 0]]),
            won("B", "C", [[6, 4], [3, 6], [7, 5]]),
            won("D", "B", [[6, 0], [6, 0]]),
            won("C", "D", [[6, 0], [6, 0]]),
        ],
    )
    assert [s["key"] for s in four[:2]] == ["B", "A"]
    assert (four[0]["played"], four[0]["wins"], four[0]["losses"], four[0]["rank"]) == (3, 2, 1, 1)
