from app.domains.availability.service.plan import diff_hours, next_court_intent
from app.domains.availability.types import HourInput, StoredHour


def test_next_court_intent() -> None:
    explicit_empty: StoredHour = {"weekday": 1, "startTime": "09:00", "endTime": "10:00", "courtId": None, "courtExplicit": True}
    explicit_full: StoredHour = {"weekday": 1, "startTime": "09:00", "endTime": "10:00", "courtId": "crt_a", "courtExplicit": True}
    assert next_court_intent(None, "crt_a") == {"explicit": True, "courtId": "crt_a"}
    assert next_court_intent(None, None) == {"explicit": False, "courtId": None}
    assert next_court_intent(explicit_empty, None) == {"explicit": True, "courtId": None}
    assert next_court_intent(explicit_full, None) == {"explicit": False, "courtId": None}


def _stored() -> StoredHour:
    return {"weekday": 1, "startTime": "09:00", "endTime": "12:00", "courtId": None, "courtExplicit": False}


def test_diff_hours_insert_update_keep() -> None:
    stored = [_stored()]
    want: HourInput = {"weekday": 1, "startTime": "09:00", "endTime": "12:00"}
    extra: HourInput = {"weekday": 2, "startTime": "10:00", "endTime": "11:00"}
    out = diff_hours(stored, [want, extra], {})
    assert out["blocked"] is False
    assert out["keep"] == [want]
    assert [r["weekday"] for r in out["insert"]] == [2]
    assert out["remove"] == []


def test_diff_hours_remove_blocked_by_skips() -> None:
    out = diff_hours([_stored()], [], {"1:09:00": 2})
    assert out == {"blocked": True, "refusals": [{"weekday": 1, "startTime": "09:00", "endTime": "12:00", "skips": 2}]}


def test_diff_hours_end_change_blocked_by_skips() -> None:
    stored = [_stored()]
    want: HourInput = {"weekday": 1, "startTime": "09:00", "endTime": "13:00"}
    out = diff_hours(stored, [want], {"1:09:00": 1})
    assert out["blocked"] is True
    kept = diff_hours(stored, [want], {})
    assert kept["blocked"] is False
    assert kept["update"] == [{"weekday": 1, "startTime": "09:00", "endTime": "13:00", "court": {"explicit": False, "courtId": None}}]


def test_diff_hours_court_change_is_update() -> None:
    stored = [_stored()]
    want: HourInput = {"weekday": 1, "startTime": "09:00", "endTime": "12:00", "courtId": "crt_a"}
    out = diff_hours(stored, [want], {})
    assert out["blocked"] is False
    assert out["update"] == [{"weekday": 1, "startTime": "09:00", "endTime": "12:00", "court": {"explicit": True, "courtId": "crt_a"}}]
    assert out["keep"] == []


def _court() -> dict:
    return {"explicit": False, "courtId": None}


def _rule() -> dict:
    return {"recurrence": "weekly", "startTime": "09:00", "endTime": "12:00", "anchor": "2026-01-05", "skips": [], "court": _court()}


def _at(iso: str):
    from datetime import datetime

    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def _visible() -> dict:
    return {"startsAt": _at("2026-01-12T17:00:00.000Z"), "endsAt": _at("2026-01-12T19:00:00.000Z")}


def test_plan_replace_once_with_suffix() -> None:
    from app.domains.availability.service.plan import plan_replace

    out = plan_replace(
        {
            "zone": "America/Los_Angeles",
            "date": "2026-01-12",
            "rule": _rule(),
            "scope": "once",
            "visible": _visible(),
            "next": {"startsAt": _at("2026-01-12T17:30:00.000Z"), "endsAt": _at("2026-01-12T18:30:00.000Z")},
            "court": {"mode": "default"},
        }
    )
    assert out == {
        "ok": True,
        "noOpCandidate": False,
        "plan": {
            "preValidation": True,
            "deleteRule": False,
            "addSkip": "2026-01-12",
            "inserts": [
                {"recurrence": "once", "date": "2026-01-12", "anchor": None, "startTime": "09:30", "endTime": "10:30", "court": _court(), "copySkips": []},
                {"recurrence": "once", "date": "2026-01-12", "anchor": None, "startTime": "11:00", "endTime": "12:00", "court": _court(), "copySkips": []},
            ],
        },
    }


def test_plan_replace_refusals() -> None:
    from app.domains.availability.service.plan import plan_replace

    base = {"zone": "America/Los_Angeles", "date": "2026-01-12", "rule": _rule(), "scope": "once", "court": {"mode": "default"}}
    late = {"startsAt": _at("2026-01-12T17:00:30.000Z"), "endsAt": _at("2026-01-12T19:00:00.000Z")}
    misaligned = dict(base, visible=late, next=None)
    assert plan_replace(misaligned) == {
        "ok": False,
        "refusal": {"reason": "not_minute_aligned", "field": "visible.startsAt", "instant": "2026-01-12T17:00:30.000Z"},
    }
    backwards = dict(base, visible={"startsAt": _at("2026-01-12T19:00:00.000Z"), "endsAt": _at("2026-01-12T17:00:00.000Z")}, next=None)
    assert plan_replace(backwards) == {"ok": False, "refusal": {"reason": "end_before_start", "field": "visible.endsAt"}}
    scoped = dict(base, rule={**_rule(), "recurrence": "once"}, scope="every_week", visible=_visible(), next=None)
    assert plan_replace(scoped) == {"ok": False, "refusal": {"reason": "scope_unsupported"}}
