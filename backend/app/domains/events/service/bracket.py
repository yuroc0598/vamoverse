from __future__ import annotations

from functools import cmp_to_key
from math import ceil, log2
from typing import Literal

from app.domains.events.types import DrawEntry, Format, MatchTiebreak, Played, SetScore, Standing


def next_power_of_two(n: int) -> int:
    return 2 ** ceil(log2(max(2, n)))


def seed_order(size: int) -> list[int]:
    order = [1, 2]
    while len(order) < size:
        n = len(order) * 2
        order = [x for s in order for x in (s, n + 1 - s)]
    return order


def first_round(entries: list[DrawEntry]) -> list[tuple[DrawEntry | None, DrawEntry | None]]:
    size = next_power_of_two(len(entries))
    slots = [entries[seed - 1] if seed - 1 < len(entries) else None for seed in seed_order(size)]
    return [(slots[i], slots[i + 1]) for i in range(0, len(slots), 2)]


def round_robin(entries: list[DrawEntry]) -> list[list[tuple[DrawEntry, DrawEntry]]]:
    current: list[DrawEntry | None] = [*entries, None] if len(entries) % 2 else [*entries]
    n = len(current)
    rounds: list[list[tuple[DrawEntry, DrawEntry]]] = []
    for _ in range(n - 1):
        matches: list[tuple[DrawEntry, DrawEntry]] = []
        for i in range(n // 2):
            a = current[i]
            b = current[n - 1 - i]
            if a is not None and b is not None:
                matches.append((a, b))
        rounds.append(matches)
        current = [current[0], current[-1], *current[1:-1]]
    return rounds


def round_label(draw_format: Format, round_num: int, total_rounds: int) -> str:
    if draw_format == "round_robin":
        return f"Round {round_num}"
    left = total_rounds - round_num
    if left == 0:
        return "Final"
    if left == 1:
        return "Semifinal"
    if left == 2:
        return "Quarterfinal"
    return f"Round of {2 ** (left + 1)}"


def score_label(
    outcome: Literal["default", "completed", "retired", "walkover", "bye"] | None,
    winner: Literal["a", "b"] | None,
    sets: list[SetScore] | None,
    match_tiebreak: MatchTiebreak | None,
) -> str | None:
    if not outcome:
        return None
    if outcome == "bye":
        return "Bye"
    if outcome == "walkover":
        return "W/O"
    if outcome == "default" and not sets:
        return "Def."
    flip = winner == "b"
    parts = []
    for s in sets or []:
        w, loser = (s["b"], s["a"]) if flip else (s["a"], s["b"])
        tie = s.get("tiebreak")
        parts.append(f"{w}-{loser}{f'({tie})' if tie is not None else ''}")
    if match_tiebreak is not None:
        a, b = match_tiebreak["a"], match_tiebreak["b"]
        parts.append(f"[{b}-{a}]" if flip else f"[{a}-{b}]")
    text = " ".join(parts)
    if outcome == "retired":
        return f"{text} ret."
    if outcome == "default":
        return f"{text} def."
    return text


def standings(keys: list[str], played: list[Played]) -> list[Standing]:
    table: dict[str, Standing] = {
        k: {"key": k, "played": 0, "wins": 0, "losses": 0, "setsWon": 0, "setsLost": 0, "gamesWon": 0, "gamesLost": 0, "rank": 0} for k in keys
    }
    for m in played:
        a_row = table.get(m["a"])
        b_row = table.get(m["b"])
        if a_row is None or b_row is None:
            continue
        a_row["played"] += 1
        b_row["played"] += 1
        winner = a_row if m["winner"] == "a" else b_row
        loser = b_row if m["winner"] == "a" else a_row
        winner["wins"] += 1
        loser["losses"] += 1
        for s in m["sets"]:
            a_row["gamesWon"] += s["a"]
            a_row["gamesLost"] += s["b"]
            b_row["gamesWon"] += s["b"]
            b_row["gamesLost"] += s["a"]
            if s["a"] > s["b"]:
                a_row["setsWon"] += 1
                b_row["setsLost"] += 1
            elif s["b"] > s["a"]:
                b_row["setsWon"] += 1
                a_row["setsLost"] += 1
        tiebreak = m.get("matchTiebreak")
        if tiebreak is not None:
            if tiebreak["a"] > tiebreak["b"]:
                a_row["setsWon"] += 1
                b_row["setsLost"] += 1
            else:
                b_row["setsWon"] += 1
                a_row["setsLost"] += 1

    def pct(w: int, lost: int) -> float:
        return w / (w + lost) if w + lost else 0

    def beat(x: str, y: str) -> bool:
        return any((m["a"] == x and m["b"] == y and m["winner"] == "a") or (m["a"] == y and m["b"] == x and m["winner"] == "b") for m in played)

    def compare(x: Standing, y: Standing) -> int:
        if y["wins"] != x["wins"]:
            return y["wins"] - x["wins"]
        tied = [z for z in table.values() if z["wins"] == x["wins"]]
        if len(tied) == 2:
            if beat(x["key"], y["key"]):
                return -1
            if beat(y["key"], x["key"]):
                return 1
        sets = pct(y["setsWon"], y["setsLost"]) - pct(x["setsWon"], x["setsLost"])
        if sets:
            return -1 if sets < 0 else 1
        games = pct(y["gamesWon"], y["gamesLost"]) - pct(x["gamesWon"], x["gamesLost"])
        if games:
            return -1 if games < 0 else 1
        return 0

    ordered = sorted(table.values(), key=cmp_to_key(compare))
    for i, row in enumerate(ordered):
        row["rank"] = i + 1
    return ordered
