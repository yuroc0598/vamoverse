from datetime import datetime
from typing import Any

from app.domains.availability.service.plan import plan_replace
from app.domains.availability.service.wall import wall_to_instant

LA = "America/Los_Angeles"
NY = "America/New_York"
DEFAULT = {"mode": "default", "courtId": None}
NO_COURT = {"explicit": False, "courtId": None}


def dt(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def span(date: str, a: str, b: str, zone: str = LA) -> dict[str, datetime]:
    return {"startsAt": wall_to_instant(date, a, zone), "endsAt": wall_to_instant(date, b, zone)}


def weekly_rule(**over: Any) -> dict[str, Any]:
    rule: dict[str, Any] = {
        "recurrence": "weekly",
        "startTime": "09:00",
        "endTime": "12:00",
        "anchor": "2026-05-26",
        "skips": ["2026-06-16"],
        "court": dict(NO_COURT),
    }
    rule.update(over)
    return rule


def once_rule(**over: Any) -> dict[str, Any]:
    rule: dict[str, Any] = {
        "recurrence": "once",
        "startTime": "09:00",
        "endTime": "12:00",
        "anchor": None,
        "skips": [],
        "court": dict(NO_COURT),
    }
    rule.update(over)
    return rule


def ask(**over: Any) -> dict[str, Any]:
    req: dict[str, Any] = {
        "zone": LA,
        "date": "2026-06-09",
        "rule": weekly_rule(),
        "scope": "once",
        "visible": span("2026-06-09", "10:00", "11:00"),
        "next": span("2026-06-09", "10:30", "11:30"),
        "court": dict(DEFAULT),
    }
    req.update(over)
    return req  # type: ignore[return-value]


def plan(**over: Any) -> dict[str, Any]:
    result = plan_replace(ask(**over))
    assert result["ok"] and not result.get("noOpCandidate"), result
    return result["plan"]


def refusal(**over: Any) -> dict[str, Any]:
    result = plan_replace(ask(**over))
    assert not result["ok"], result
    return result["refusal"]


def pieces(rows: list[dict[str, Any]]) -> list[list[Any]]:
    return [[r["recurrence"], r["date"], r["anchor"], r["startTime"], r["endTime"], r["copySkips"]] for r in rows]


def test_once_on_weekly_skips_only_that_date() -> None:
    got = plan(scope="once")
    assert got["deleteRule"] is False and got["addSkip"] == "2026-06-09"
    assert pieces(got["inserts"]) == [
        ["once", "2026-06-09", None, "09:00", "10:00", []],
        ["once", "2026-06-09", None, "10:30", "11:30", []],
        ["once", "2026-06-09", None, "11:00", "12:00", []],
    ]


def test_every_week_keeps_anchor_and_skips() -> None:
    got = plan(scope="every_week")
    assert got["deleteRule"] is True and got["addSkip"] is None
    assert pieces(got["inserts"]) == [
        ["weekly", None, "2026-05-26", "09:00", "10:00", ["2026-06-16"]],
        ["weekly", None, "2026-05-26", "10:30", "11:30", ["2026-06-16"]],
        ["weekly", None, "2026-05-26", "11:00", "12:00", ["2026-06-16"]],
    ]


def test_remove_keeps_only_outside_parts() -> None:
    assert [[r["startTime"], r["endTime"]] for r in plan(scope="once", next=None)["inserts"]] == [["09:00", "10:00"], ["11:00", "12:00"]]
    assert [[r["recurrence"], r["startTime"], r["endTime"]] for r in plan(scope="every_week", next=None)["inserts"]] == [
        ["weekly", "09:00", "10:00"],
        ["weekly", "11:00", "12:00"],
    ]
    whole = plan(scope="every_week", next=None, visible=span("2026-06-09", "09:00", "12:00"))
    assert (whole["deleteRule"], whole["addSkip"], whole["inserts"]) == (True, None, [])
    once_whole = plan(scope="once", next=None, visible=span("2026-06-09", "09:00", "12:00"))
    assert (once_whole["deleteRule"], once_whole["addSkip"], once_whole["inserts"]) == (False, "2026-06-09", [])


def test_once_rule_replaced_by_date_pieces() -> None:
    got = plan(rule=once_rule(), scope="once")
    assert (got["deleteRule"], got["addSkip"]) == (True, None)
    assert all(r["recurrence"] == "once" and r["date"] == "2026-06-09" for r in got["inserts"])
    assert refusal(rule=once_rule(), scope="every_week") == {"reason": "scope_unsupported"}


def test_court_intent_flows_to_replacement_only() -> None:
    explicit = {"explicit": True, "courtId": "crt_a"}
    got = plan(rule=weekly_rule(court=explicit), court={"mode": "explicit", "courtId": "crt_b"})
    assert [r["court"] for r in got["inserts"]] == [explicit, {"explicit": True, "courtId": "crt_b"}, explicit]
    assert plan(rule=weekly_rule(court=explicit), court=dict(DEFAULT))["inserts"][1]["court"] == NO_COURT


def test_unavailable_court_stays_explicit_on_retained() -> None:
    unavailable = {"explicit": True, "courtId": None}
    got = plan(rule=weekly_rule(court=unavailable), court={"mode": "explicit", "courtId": "crt_b"})
    assert [r["court"] for r in got["inserts"]] == [unavailable, {"explicit": True, "courtId": "crt_b"}, unavailable]
    kept = plan(rule=weekly_rule(court=unavailable), scope="every_week", next=None)
    assert [r["court"] for r in kept["inserts"]] == [unavailable, unavailable]
    same = span("2026-06-09", "10:00", "11:00", LA)
    assert plan_replace(ask(rule=weekly_rule(court=unavailable), scope="every_week", next=same, visible=same, court=dict(DEFAULT)))["noOpCandidate"] is False


def test_no_op_candidate_only_when_nothing_differs() -> None:
    same = span("2026-06-09", "10:00", "11:00")
    assert plan_replace(ask(scope="every_week", next=same)) == {"ok": True, "plan": None, "noOpCandidate": True}
    changed = plan_replace(ask(scope="every_week", next=same, court={"mode": "explicit", "courtId": "c"}))
    assert changed["ok"] and changed["noOpCandidate"] is False and "plan" in changed
    assert plan_replace(ask(scope="once", next=same))["noOpCandidate"] is False
    assert plan_replace(ask(rule=once_rule(), scope="once", next=same)) == {"ok": True, "plan": None, "noOpCandidate": True}


def test_refusals_for_order_source_and_day_boundary() -> None:
    assert refusal(next={"startsAt": dt("2026-06-09T18:00:00Z"), "endsAt": dt("2026-06-09T17:00:00Z")}) == {
        "reason": "end_before_start",
        "field": "next.endsAt",
    }
    assert refusal(visible=span("2026-06-09", "08:00", "10:00")) == {"reason": "visible_outside_source", "field": "visible.startsAt"}
    assert refusal(visible=span("2026-06-09", "10:00", "13:00")) == {"reason": "visible_outside_source", "field": "visible.endsAt"}
    got = refusal(next={"startsAt": wall_to_instant("2026-06-09", "22:00", LA), "endsAt": wall_to_instant("2026-06-10", "00:00", LA)})
    assert (got["reason"], got["field"], got["role"]) == ("boundary_outside_day", "next.endsAt", "new_endpoint")


def test_refusal_order_is_scope_order_source_fold() -> None:
    fold = {"rule": once_rule(startTime="00:30", endTime="03:00"), "zone": NY, "date": "2026-11-01"}
    second = {"startsAt": dt("2026-11-01T06:15:00Z"), "endsAt": dt("2026-11-01T08:00:00Z")}
    assert refusal(**fold, scope="every_week", visible=second, next=second) == {"reason": "scope_unsupported"}
    assert (
        refusal(
            **fold,
            scope="once",
            visible={"startsAt": dt("2026-11-01T04:00:00Z"), "endsAt": second["endsAt"]},
            next={"startsAt": second["endsAt"], "endsAt": second["startsAt"]},
        )["reason"]
        == "end_before_start"
    )
    assert (
        refusal(**fold, scope="once", visible={"startsAt": dt("2026-11-01T04:00:00Z"), "endsAt": second["endsAt"]}, next=second)["reason"]
        == "visible_outside_source"
    )
    assert refusal(**fold, scope="once", visible=second, next=second)["reason"] == "fold_unrepresentable"


def ny_base(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "zone": NY,
        "date": "2026-11-01",
        "rule": weekly_rule(startTime="00:30", endTime="03:00", anchor="2026-10-25", skips=[]),
    }
    base.update(over)
    return base


def first_fold() -> dict[str, datetime]:
    return {"startsAt": dt("2026-11-01T04:30:00Z"), "endsAt": dt("2026-11-01T05:30:00Z")}


def second_fold() -> dict[str, datetime]:
    return {"startsAt": dt("2026-11-01T06:15:00Z"), "endsAt": dt("2026-11-01T08:00:00Z")}


def test_fold_refuses_retained_prefix_end_in_second_fold() -> None:
    second = second_fold()
    got = refusal(**ny_base(), scope="once", visible=second, next={"startsAt": dt("2026-11-01T07:00:00Z"), "endsAt": second["endsAt"]})
    assert (got["reason"], got["field"], got["role"], got["instant"], got["wall"]) == (
        "fold_unrepresentable",
        "visible.startsAt",
        "retained_prefix_end",
        "2026-11-01T06:15:00.000Z",
        "01:15",
    )
    assert refusal(**ny_base(), scope="every_week", visible=second, next=None)["role"] == "retained_prefix_end"


def test_fold_refuses_new_endpoint_and_suffix_start_in_second_fold() -> None:
    first = first_fold()
    got = refusal(**ny_base(), scope="once", visible=first, next={"startsAt": first["startsAt"], "endsAt": dt("2026-11-01T06:30:00Z")})
    assert (got["reason"], got["field"], got["role"], got["wall"]) == ("fold_unrepresentable", "next.endsAt", "new_endpoint", "01:30")
    wide = {"startsAt": dt("2026-11-01T04:30:00Z"), "endsAt": dt("2026-11-01T06:20:00Z")}
    assert refusal(**ny_base(), scope="once", visible=wide, next=None)["field"] == "visible.endsAt"


def test_first_fold_sibling_edits_leave_other_fragment() -> None:
    first = first_fold()
    second = second_fold()
    got = plan(**ny_base(), scope="once", visible=first, next={"startsAt": dt("2026-11-01T04:45:00Z"), "endsAt": first["endsAt"]})
    assert [[r["startTime"], r["endTime"]] for r in got["inserts"]] == [["00:45", "01:30"], ["01:30", "03:00"]]
    instants = [(wall_to_instant("2026-11-01", r["startTime"], NY), wall_to_instant("2026-11-01", r["endTime"], NY)) for r in got["inserts"]]
    assert [(a.isoformat(), b.isoformat()) for a, b in instants][-1] == ("2026-11-01T05:30:00+00:00", second["endsAt"].isoformat())
    assert second["startsAt"] > instants[-1][0]


def test_interval_crossing_both_folds_when_endpoints_round_trip() -> None:
    whole = {"startsAt": dt("2026-11-01T04:30:00Z"), "endsAt": dt("2026-11-01T08:00:00Z")}
    got = plan(**ny_base(), scope="once", visible=whole, next={"startsAt": dt("2026-11-01T04:45:00Z"), "endsAt": dt("2026-11-01T07:30:00Z")})
    assert [[r["startTime"], r["endTime"]] for r in got["inserts"]] == [["00:45", "02:30"]]


def test_writes_on_23_and_25_hour_days_and_across_spring_gap() -> None:
    spring = ask(
        zone=NY,
        date="2026-03-08",
        rule=weekly_rule(startTime="01:00", endTime="04:00", anchor="2026-03-01", skips=[]),
        scope="once",
        visible={"startsAt": dt("2026-03-08T06:00:00Z"), "endsAt": dt("2026-03-08T08:00:00Z")},
        next={"startsAt": dt("2026-03-08T06:30:00Z"), "endsAt": dt("2026-03-08T07:30:00Z")},
    )
    assert [[r["startTime"], r["endTime"]] for r in plan_replace(spring)["plan"]["inserts"]] == [["01:30", "03:30"]]
    fall = ask(
        zone=NY,
        date="2026-11-01",
        rule=weekly_rule(startTime="09:00", endTime="17:00", anchor="2026-10-25", skips=[]),
        scope="every_week",
        visible=span("2026-11-01", "10:00", "11:00", NY),
        next=span("2026-11-01", "10:00", "12:00", NY),
    )
    assert [[r["startTime"], r["endTime"]] for r in plan_replace(fall)["plan"]["inserts"]] == [["09:00", "10:00"], ["10:00", "12:00"], ["11:00", "17:00"]]


def test_same_wall_label_on_two_folds_names_different_instants() -> None:
    assert wall_to_instant("2026-11-01", "01:15", NY).isoformat() == "2026-11-01T05:15:00+00:00"
    assert second_fold()["startsAt"].isoformat() != wall_to_instant("2026-11-01", "01:15", NY).isoformat()


def test_non_minute_endpoint_refused_on_every_field() -> None:
    cases = [
        ({"visible": {"startsAt": dt("2026-06-09T17:00:30Z"), "endsAt": wall_to_instant("2026-06-09", "11:00", LA)}}, "visible.startsAt"),
        ({"visible": {"startsAt": wall_to_instant("2026-06-09", "10:00", LA), "endsAt": dt("2026-06-09T18:00:00.500Z")}}, "visible.endsAt"),
        ({"next": {"startsAt": dt("2026-06-09T17:30:00.001Z"), "endsAt": wall_to_instant("2026-06-09", "11:30", LA)}}, "next.startsAt"),
        ({"next": {"startsAt": wall_to_instant("2026-06-09", "10:30", LA), "endsAt": dt("2026-06-09T18:30:59.999Z")}}, "next.endsAt"),
    ]
    for over, field in cases:
        got = refusal(**over)
        assert (got["reason"], got["field"]) == ("not_minute_aligned", field)
    assert refusal(next={"startsAt": "not-a-date", "endsAt": wall_to_instant("2026-06-09", "11:30", LA)}) == {
        "reason": "not_minute_aligned",
        "field": "next.startsAt",
        "instant": "invalid",
    }


def test_gate_runs_before_no_op_and_before_other_rules() -> None:
    seconds = {"startsAt": dt("2026-06-09T17:00:30Z"), "endsAt": wall_to_instant("2026-06-09", "11:00", LA)}
    got = plan_replace(ask(scope="every_week", visible=seconds, next=seconds))
    assert (got["ok"], got["refusal"]["reason"], got["refusal"]["field"]) == (False, "not_minute_aligned", "next.startsAt")
    assert plan_replace(ask(scope="every_week", next=span("2026-06-09", "10:00", "11:00"), visible=span("2026-06-09", "10:00", "11:00"))) == {
        "ok": True,
        "plan": None,
        "noOpCandidate": True,
    }
    off = dt("2026-06-09T17:30:01Z")
    assert (
        refusal(rule=once_rule(), scope="every_week", next={"startsAt": off, "endsAt": wall_to_instant("2026-06-09", "11:30", LA)})["reason"]
        == "not_minute_aligned"
    )
    got = refusal(next={"startsAt": wall_to_instant("2026-06-09", "11:30", LA), "endsAt": off})
    assert (got["reason"], got["field"]) == ("not_minute_aligned", "next.endsAt")
    got = refusal(visible={"startsAt": dt("2026-06-09T15:00:00.005Z"), "endsAt": wall_to_instant("2026-06-09", "10:00", LA)})
    assert (got["reason"], got["field"]) == ("not_minute_aligned", "visible.startsAt")


def test_fold_refused_before_outside_day_regardless_of_carrier() -> None:
    fall = ny_base(scope="once")
    prev_day = dt("2026-10-31T20:00:00Z")
    next_midnight = dt("2026-11-02T05:00:00Z")
    first, second = first_fold(), second_fold()
    assert refusal(**fall, visible=second, next={"startsAt": dt("2026-11-01T07:00:00Z"), "endsAt": next_midnight})["field"] == "visible.startsAt"
    assert refusal(**fall, visible=first, next={"startsAt": prev_day, "endsAt": dt("2026-11-01T06:30:00Z")})["field"] == "next.endsAt"
    assert refusal(**fall, visible=first, next={"startsAt": dt("2026-11-01T06:30:00Z"), "endsAt": next_midnight})["field"] == "next.startsAt"


def test_endpoint_order_within_one_reason() -> None:
    fall = ny_base(scope="once")
    prev_day = dt("2026-10-31T20:00:00Z")
    next_midnight = dt("2026-11-02T05:00:00Z")
    first, second = first_fold(), second_fold()
    assert refusal(**fall, visible=second, next={"startsAt": dt("2026-11-01T06:15:00Z"), "endsAt": dt("2026-11-01T06:45:00Z")})["field"] == "next.startsAt"
    assert refusal(**fall, visible=second, next={"startsAt": dt("2026-11-01T07:00:00Z"), "endsAt": dt("2026-11-01T07:30:00Z")})["field"] == "visible.startsAt"
    got = refusal(**fall, visible=first, next={"startsAt": prev_day, "endsAt": next_midnight})
    assert (got["reason"], got["field"]) == ("boundary_outside_day", "next.startsAt")


def test_plans_are_pre_validation_for_later_refusal() -> None:
    got = plan(scope="every_week", next=span("2026-06-09", "09:00", "10:30"))
    assert got["preValidation"] is True
    assert [r["startTime"] for r in got["inserts"]] == ["09:00", "09:00", "11:00"]
    assert got["inserts"][0]["endTime"] > got["inserts"][1]["startTime"]
    again = plan_replace(ask(scope="every_week", next=span("2026-06-09", "10:00", "11:00"), visible=span("2026-06-09", "10:00", "11:00")))
    assert again == {"ok": True, "plan": None, "noOpCandidate": True}
    assert "unchanged" not in again
