import random
from typing import Any

import pytest

from app.domains.availability.service.plan import diff_hours, next_court_intent, plan_replace
from app.domains.availability.service.wall import wall_to_instant
from tests import world


def stored(weekday: int, start: str, end: str, court_id: str | None = None, explicit: bool = False) -> dict[str, Any]:
    return {"weekday": weekday, "startTime": start, "endTime": end, "courtId": court_id, "courtExplicit": explicit}


def test_diff_hours_refuses_rules_with_skips() -> None:
    rows = [stored(2, "09:00", "12:00"), stored(3, "09:00", "12:00")]
    skips = {"2:09:00": 3}
    for data in [
        [{"weekday": 3, "startTime": "09:00", "endTime": "12:00"}],
        [{"weekday": 2, "startTime": "10:00", "endTime": "12:00"}, {"weekday": 3, "startTime": "09:00", "endTime": "12:00"}],
        [{"weekday": 2, "startTime": "09:00", "endTime": "13:00"}, {"weekday": 3, "startTime": "09:00", "endTime": "12:00"}],
    ]:
        assert diff_hours(rows, data, skips) == {
            "blocked": True,
            "refusals": [{"weekday": 2, "startTime": "09:00", "endTime": "12:00", "skips": 3}],
        }


def test_diff_hours_passes_same_court_new_and_unskipped_remove() -> None:
    rows = [stored(2, "09:00", "12:00"), stored(3, "09:00", "12:00")]
    skips = {"2:09:00": 3}
    same = [{"weekday": 2, "startTime": "09:00", "endTime": "12:00"}, {"weekday": 3, "startTime": "09:00", "endTime": "12:00"}]
    assert diff_hours(rows, same, skips) == {"blocked": False, "keep": same, "update": [], "insert": [], "remove": []}
    court = diff_hours(rows, [{**same[0], "courtId": "crt_a"}, same[1]], skips)
    assert court["blocked"] is False
    assert court["update"] == [{"weekday": 2, "startTime": "09:00", "endTime": "12:00", "court": {"explicit": True, "courtId": "crt_a"}}]
    assert diff_hours(rows, [same[0]], skips)["remove"] == [{"weekday": 3, "startTime": "09:00"}]
    assert len(diff_hours(rows, [*same, {"weekday": 4, "startTime": "09:00", "endTime": "10:00"}], skips)["insert"]) == 1


def test_diff_hours_intent_never_defaults_unavailable() -> None:
    assert next_court_intent(None, "crt_a") == {"explicit": True, "courtId": "crt_a"}
    assert next_court_intent(stored(1, "09:00", "10:00"), None) == {"explicit": False, "courtId": None}
    assert next_court_intent(stored(1, "09:00", "10:00", "crt_a", True), None) == {"explicit": False, "courtId": None}
    assert next_court_intent(stored(1, "09:00", "10:00", None, True), None) == {"explicit": True, "courtId": None}
    rows = [stored(1, "09:00", "10:00", None, True), stored(2, "09:00", "10:00", "crt_a", True), stored(3, "09:00", "10:00")]
    data = [
        {"weekday": 1, "startTime": "09:00", "endTime": "10:00"},
        {"weekday": 2, "startTime": "09:00", "endTime": "10:00"},
        {"weekday": 3, "startTime": "09:00", "endTime": "10:00"},
    ]
    done = diff_hours(rows, data, {})
    assert done["blocked"] is False
    assert [k["weekday"] for k in done["keep"]] == [1, 3]
    assert done["update"] == [{"weekday": 2, "startTime": "09:00", "endTime": "10:00", "court": {"explicit": False, "courtId": None}}]


def test_diff_hours_keys_without_weekly_rules() -> None:
    assert sorted(diff_hours([], [], {}).keys()) == ["blocked", "insert", "keep", "remove", "update"]


def hhmm(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


def normalize(pairs: list[list[int]]) -> list[list[int]]:
    kept = sorted([p for p in pairs if p[1] > p[0]])
    out: list[list[int]] = []
    for a, b in kept:
        if out and a <= out[-1][1]:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def apply(rule: dict[str, Any], date: str, add_skip: str | None, delete: bool, inserts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rows = [
        {
            "recurrence": rule["recurrence"],
            "anchor": rule["anchor"],
            "date": date if rule["recurrence"] == "once" else None,
            "startTime": rule["startTime"],
            "endTime": rule["endTime"],
            "skips": set(rule["skips"]),
        }
    ]
    if add_skip:
        rows[0]["skips"].add(add_skip)
    if delete:
        rows.clear()
    for r in inserts:
        rows.append(
            {
                "recurrence": r["recurrence"],
                "anchor": r["anchor"],
                "date": r["date"],
                "startTime": r["startTime"],
                "endTime": r["endTime"],
                "skips": set(r["copySkips"]),
            }
        )
    return rows


def on(rows: list[dict[str, Any]], day: str) -> list[list[int]]:
    def mins(t: str) -> int:
        return int(t[:2]) * 60 + int(t[3:])

    return normalize(
        [
            [mins(r["startTime"]), mins(r["endTime"])]
            for r in rows
            if (r["recurrence"] == "once" and r["date"] == day)
            or (
                r["recurrence"] == "weekly"
                and r["anchor"] is not None
                and day >= r["anchor"]
                and world.api_weekday(day) == world.api_weekday(r["anchor"])
                and day not in r["skips"]
            )
        ]
    )


@pytest.mark.parametrize("seed", [20261204])
def test_plan_preserves_outside_span_over_generated_cases(seed: int) -> None:
    rnd = random.Random(seed)
    date = "2026-06-09"
    zone = "America/Los_Angeles"

    def span(a: int, b: int) -> dict[str, Any]:
        return {"startsAt": wall_to_instant(date, hhmm(a), zone), "endsAt": wall_to_instant(date, hhmm(b), zone)}

    for _ in range(600):
        a = rnd.randrange(1300)
        b = a + 30 + rnd.randrange(1380 - a - 30 + 1)
        va = a + rnd.randrange(b - a)
        vb = va + 1 + rnd.randrange(b - va)
        na = rnd.randrange(1380)
        nb = na + 1 + rnd.randrange(1439 - na)
        weekly = rnd.randrange(2) == 0
        scope = "every_week" if weekly and rnd.randrange(2) == 0 else "once"
        remove = rnd.randrange(5) == 0
        rule = {
            "recurrence": "weekly" if weekly else "once",
            "startTime": hhmm(a),
            "endTime": hhmm(b),
            "anchor": "2026-05-26" if weekly else None,
            "skips": ["2026-06-16"] if weekly else [],
            "court": {"explicit": False, "courtId": None},
        }
        result = plan_replace(
            {
                "zone": zone,
                "date": date,
                "rule": rule,
                "scope": scope,
                "visible": span(va, vb),
                "next": None if remove else span(na, nb),
                "court": {"mode": "default", "courtId": None},
            }
        )
        assert result["ok"], (result, a, b, va, vb, na, nb)
        if result.get("noOpCandidate"):
            continue
        before = apply(rule, date, None, False, [])
        after = apply(rule, date, result["plan"]["addSkip"], result["plan"]["deleteRule"], result["plan"]["inserts"])
        assert on(after, date) == normalize([[a, va], [vb, b]] if remove else [[a, va], [vb, b], [na, nb]])
        every = weekly and scope == "every_week"
        for offset in (-7, -1, 1, 7, 14, 21):
            day = f"2026-06-{9 + offset:02d}"
            if not every:
                assert on(after, day) == on(before, day)
            elif not on(before, day):
                assert on(after, day) == []
            else:
                assert on(after, day) == normalize([[a, va], [vb, b]] if remove else [[a, va], [vb, b], [na, nb]])
        if every:
            assert all(r["anchor"] == rule["anchor"] and r["copySkips"] == rule["skips"] for r in result["plan"]["inserts"])
            assert on(after, "2026-06-16") == []
