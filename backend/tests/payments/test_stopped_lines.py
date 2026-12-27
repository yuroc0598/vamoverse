import pytest

from app.domains.payments.service.quote_lines import stopped_lines

ZONE = "America/Los_Angeles"
FREE = "2026-12-21T09:00:00-08:00"
TRAILER = "Nothing was booked or charged."
CASE12 = "This payment page was out of date. Below are today’s price and terms."


def _member(**over: object) -> dict:
    member: dict = {
        "id": "reg_1",
        "player": "Noah",
        "price": 15000,
        "base": 15000,
        "back": 15000,
        "freeUntil": FREE,
        "fullDays": 7,
        "latePct": 50,
        "dayIds": ["day_1", "day_2"],
        "days": [
            {"id": "day_1", "date": "2026-12-21", "startsAt": "2026-12-21T09:00:00-08:00", "status": "scheduled"},
            {"id": "day_2", "date": "2026-12-23", "startsAt": "2026-12-23T09:00:00-08:00", "status": "scheduled"},
        ],
        "optionId": "opt_1",
        "room": True,
    }
    member.update(over)
    return member


def _stored(members: list[dict]) -> dict:
    return {"totalCents": 15000, "detail": {"kind": "registration", "members": members}}


def _live(members: list[dict]) -> dict:
    return {"totalCents": 15000, "detail": {"kind": "registration", "members": members}}


def test_deadline_line() -> None:
    lines = stopped_lines("registration", _stored([_member()]), _live([_member(back=7500)]), ZONE, "Alex Rivera")
    assert lines == ["Free cancelling ended Mon, Dec 21 at 9 AM.", "If you cancel now, $75 comes back.", TRAILER]


def test_deadline_line_card_fee() -> None:
    stored = _stored([_member()])
    stored["totalCents"] = 15479
    lines = stopped_lines("registration", stored, _live([_member(back=7500)]), ZONE, "Alex Rivera")
    assert lines == ["Free cancelling ended Mon, Dec 21 at 9 AM.", "If you cancel now, $75 comes back, without the card fee.", TRAILER]


def test_deadline_line_nothing_back() -> None:
    stored = _stored([_member()])
    stored["totalCents"] = 15479
    lines = stopped_lines("registration", stored, _live([_member(back=0)]), ZONE, "Alex Rivera")
    assert lines == ["Free cancelling ended Mon, Dec 21 at 9 AM.", "If you cancel now, nothing comes back.", TRAILER]


def test_price_line() -> None:
    lines = stopped_lines("registration", _stored([_member(price=3000)]), _live([_member(price=3500)]), ZONE, "Alex Rivera")
    assert lines == ["It now costs $35, not $30.", TRAILER]


def test_day_cancelled_line() -> None:
    day = {"id": "day_9", "date": "2026-12-29", "startsAt": "2026-12-29T09:00:00-08:00", "status": "scheduled"}
    gone = {**day, "status": "cancelled"}
    lines = stopped_lines("registration", _stored([_member(dayIds=["day_9"], days=[day])]), _live([_member(dayIds=["day_9"], days=[gone])]), ZONE, "Alex")
    assert lines == ["Tue, Dec 29 was cancelled.", TRAILER]


def test_seed_cancelled_day_stays_silent() -> None:
    gone = {"id": "day_9", "date": "2026-12-22", "startsAt": "2026-12-22T09:00:00-08:00", "status": "cancelled"}
    lines = stopped_lines(
        "registration", _stored([_member(dayIds=["day_9"], days=[gone])]), _live([_member(dayIds=["day_9"], days=[gone], back=7500)]), ZONE, "Alex"
    )
    assert lines == ["Free cancelling ended Mon, Dec 21 at 9 AM.", "If you cancel now, $75 comes back.", TRAILER]


def test_day_removed_from_signup_line() -> None:
    day = {"id": "day_9", "date": "2026-12-29", "startsAt": "2026-12-29T09:00:00-08:00", "status": "scheduled"}
    lines = stopped_lines("registration", _stored([_member(dayIds=["day_9"], days=[day])]), _live([_member(dayIds=[], days=[])]), ZONE, "Alex")
    assert lines == ["Tue, Dec 29 was cancelled.", TRAILER]


def test_day_moved_line() -> None:
    before = {"id": "day_9", "date": "2026-12-29", "startsAt": "2026-12-29T09:00:00-08:00", "status": "scheduled"}
    after = {"id": "day_9", "date": "2026-12-31", "startsAt": "2026-12-31T09:00:00-08:00", "status": "scheduled"}
    lines = stopped_lines("registration", _stored([_member(dayIds=["day_9"], days=[before])]), _live([_member(dayIds=["day_9"], days=[after])]), ZONE, "Alex")
    assert lines == ["Dec 29 moved to Thu, Dec 31.", TRAILER]


def test_rule_window_line() -> None:
    lines = stopped_lines("registration", _stored([_member(fullDays=1)]), _live([_member(fullDays=2)]), ZONE, "Alex Rivera")
    assert lines == ["Alex changed the cancellation terms: free cancelling now ends 48 hours before, not 24.", TRAILER]


def test_rule_late_fee_line() -> None:
    lines = stopped_lines("registration", _stored([_member(price=4000, latePct=0)]), _live([_member(price=4000, latePct=50)]), ZONE, "Alex Rivera")
    assert lines == ["Alex changed the cancellation terms: the late fee is now $20 (half), not $40 (the full price).", TRAILER]


def test_last_spot_line() -> None:
    lines = stopped_lines("registration", _stored([_member(room=True)]), _live([_member(room=False)]), ZONE, "Alex")
    assert lines == ["The last spot was just taken.", TRAILER]


def test_pack_price_line() -> None:
    old = {
        "totalCents": 8000,
        "detail": {"kind": "purchase", "name": "10 private lessons", "pkgPrice": 8000, "credits": 10, "kinds": ["private"], "duration": 60, "validDays": 90},
    }
    new = {"totalCents": 8000, "detail": {**old["detail"], "pkgPrice": 8500}}
    assert stopped_lines("purchase", old, new, "UTC", "") == ["10 private lessons now cost $85, not $80.", "Nothing was charged."]


def test_pack_terms_line() -> None:
    old = {
        "totalCents": 8000,
        "detail": {"kind": "purchase", "name": "Group pack", "pkgPrice": 8000, "credits": 4, "kinds": ["group"], "duration": 60, "validDays": 90},
    }
    new = {"totalCents": 8000, "detail": {**old["detail"], "kinds": ["private"]}}
    assert stopped_lines("purchase", old, new, "UTC", "") == ["Group pack now count for private lessons, not group lessons.", "Nothing was charged."]


def test_pack_duration_only_falls_back_to_case12() -> None:
    old = {
        "totalCents": 8000,
        "detail": {"kind": "purchase", "name": "Group pack", "pkgPrice": 8000, "credits": 4, "kinds": ["group"], "duration": 60, "validDays": 90},
    }
    new = {"totalCents": 8000, "detail": {**old["detail"], "duration": 90}}
    assert stopped_lines("purchase", old, new, "UTC", "") == [CASE12, "Nothing was charged."]


def test_unverifiable_is_generic() -> None:
    assert stopped_lines("registration", _stored([_member()]), None, ZONE, "Alex") == [CASE12, TRAILER]


def test_same_deadline_for_two_children_said_once() -> None:
    first, second = _member(id="reg_1"), _member(id="reg_2")
    lines = stopped_lines("registration", _stored([first, second]), _live([_member(id="reg_1", back=7500), _member(id="reg_2", back=7500)]), ZONE, "Alex")
    assert lines == ["Free cancelling ended Mon, Dec 21 at 9 AM.", "If you cancel now, $150 comes back.", TRAILER]


def test_one_ended_of_two_names_both_children() -> None:
    from datetime import datetime

    stop_ms = int(datetime.fromisoformat("2026-12-20T17:00:00+00:00").timestamp() * 1000)
    first = _member(id="reg_1", player="Noah Kim")
    second = _member(id="reg_2", player="Leo Kim")
    live = [_member(id="reg_1", player="Noah Kim"), _member(id="reg_2", player="Leo Kim", back=7500)]
    lines = stopped_lines("registration", _stored([first, second]), _live(live), ZONE, "Alex", None, stop_ms)
    assert lines == [
        "Free cancelling ended Mon, Dec 21 at 9 AM for Leo.",
        "If you cancel now, $75 comes back for Leo.",
        "Free cancelling for Noah ends Mon, Dec 21 at 9 AM.",
        TRAILER,
    ]


def test_one_ended_of_two_venmo_no_fee_clause() -> None:
    from datetime import datetime

    stop_ms = int(datetime.fromisoformat("2026-12-20T17:00:00+00:00").timestamp() * 1000)
    first = _member(id="reg_1", player="Noah Kim")
    second = _member(id="reg_2", player="Leo Kim", freeUntil="2026-12-23T09:00:00-08:00")
    live = [_member(id="reg_1", player="Noah Kim", back=7500), _member(id="reg_2", player="Leo Kim", back=15000, freeUntil="2026-12-23T09:00:00-08:00")]
    lines = stopped_lines("registration", _stored([first, second]), _live(live), ZONE, "Alex", None, stop_ms)
    assert lines == [
        "Free cancelling ended Mon, Dec 21 at 9 AM for Noah.",
        "If you cancel now, $75 comes back for Noah.",
        "Free cancelling for Leo ends Wed, Dec 23 at 9 AM.",
        TRAILER,
    ]


def test_one_ended_card_names_both_fee_only_on_ended() -> None:
    from datetime import datetime

    stop_ms = int(datetime.fromisoformat("2026-12-20T17:00:00+00:00").timestamp() * 1000)
    first = _member(id="reg_1", player="Noah Kim")
    second = _member(id="reg_2", player="Leo Kim")
    stored = _stored([first, second])
    stored["totalCents"] = 30959
    live = [_member(id="reg_1", player="Noah Kim"), _member(id="reg_2", player="Leo Kim", back=7500)]
    lines = stopped_lines("registration", stored, _live(live), ZONE, "Alex", None, stop_ms)
    assert lines == [
        "Free cancelling ended Mon, Dec 21 at 9 AM for Leo.",
        "If you cancel now, $75 comes back for Leo, without the card fee.",
        "Free cancelling for Noah ends Mon, Dec 21 at 9 AM.",
        TRAILER,
    ]


def test_different_deadlines_name_each_child() -> None:
    first = _member(id="reg_1", player="Noah Kim")
    second = _member(id="reg_2", player="Leo Kim", freeUntil="2026-12-23T09:00:00-08:00")
    live = [_member(id="reg_1", player="Noah Kim", back=7500), _member(id="reg_2", player="Leo Kim", back=7500, freeUntil="2026-12-23T09:00:00-08:00")]
    lines = stopped_lines("registration", _stored([first, second]), _live(live), ZONE, "Alex")
    assert lines == [
        "Free cancelling ended Mon, Dec 21 at 9 AM for Noah.",
        "If you cancel now, $75 comes back for Noah.",
        "Free cancelling ended Wed, Dec 23 at 9 AM for Leo.",
        "If you cancel now, $75 comes back for Leo.",
        TRAILER,
    ]


def test_price_line_suppressed_when_a_day_changed() -> None:
    day = {"id": "day_9", "date": "2026-12-29", "startsAt": "2026-12-29T09:00:00-08:00", "status": "scheduled"}
    gone = {**day, "status": "cancelled"}
    lines = stopped_lines(
        "registration",
        _stored([_member(price=15000, dayIds=["day_9"], days=[day])]),
        _live([_member(price=7500, back=7500, dayIds=["day_9"], days=[gone])]),
        ZONE,
        "Alex",
    )
    assert lines == ["Tue, Dec 29 was cancelled.", TRAILER]


def _booking_member(**over: object) -> dict:
    member: dict = {
        "id": "bkg_1",
        "player": "Noah",
        "price": 5500,
        "back": 5500,
        "freeUntil": "2026-12-26T02:00:00+00:00",
        "windowHours": 24,
        "feePct": 50,
        "status": "held",
    }
    member.update(over)
    return member


def _booking_stored(members: list[dict]) -> dict:
    return {"totalCents": 5500, "detail": {"kind": "booking", "members": members}}


def _booking_live(members: list[dict]) -> dict:
    return {"totalCents": 5500, "detail": {"kind": "booking", "members": members}}


def test_lesson_free_until_moved_earlier_line() -> None:
    stop_ms = 1798092000000
    lines = stopped_lines(
        "booking",
        _booking_stored([_booking_member()]),
        _booking_live([_booking_member(freeUntil="2026-12-24T05:00:00+00:00")]),
        "America/Los_Angeles",
        "Alex",
        "terms_changed",
        stop_ms,
    )
    assert lines == ["Free cancelling ended Wed, Dec 23 at 9 PM.", "If you cancel now, $55 comes back.", TRAILER]


def test_lesson_free_until_moved_but_future_is_generic() -> None:
    stop_ms = 1797828000000
    lines = stopped_lines(
        "booking",
        _booking_stored([_booking_member()]),
        _booking_live([_booking_member(freeUntil="2026-12-27T02:00:00+00:00")]),
        "America/Los_Angeles",
        "Alex",
        "terms_changed",
        stop_ms,
    )
    assert lines == [CASE12, TRAILER]


def test_pack_valid_days_line() -> None:
    old = {
        "totalCents": 8000,
        "detail": {"kind": "purchase", "name": "10 private lessons", "pkgPrice": 8000, "credits": 10, "kinds": ["private"], "duration": 60, "validDays": 180},
    }
    new = {"totalCents": 8000, "detail": {**old["detail"], "validDays": 90}}
    assert stopped_lines("purchase", old, new, "UTC", "") == ["10 private lessons are now valid for 3 months, not 6.", "Nothing was charged."]


@pytest.mark.parametrize(
    "before,after,line",
    [
        (90, 30, "are now valid for 1 month, not 3."),
        (30, 90, "are now valid for 3 months, not 1."),
        (90, 7, "are now valid for 7 days, not 3 months."),
        (7, 30, "are now valid for 1 month, not 7 days."),
        (90, None, "no longer have an end date."),
        (7, None, "no longer have an end date."),
        (None, 90, "are now valid for 3 months. Before, they had no end date."),
        (None, 7, "are now valid for 7 days. Before, they had no end date."),
    ],
)
def test_pack_end_dates_come_and_go(before: int | None, after: int | None, line: str) -> None:
    detail = {"kind": "purchase", "name": "10 private lessons", "pkgPrice": 8000, "credits": 10, "kinds": ["private"], "duration": 60, "validDays": before}
    new = {"totalCents": 8000, "detail": {**detail, "validDays": after}}
    assert stopped_lines("purchase", {"totalCents": 8000, "detail": detail}, new, "UTC", "") == [f"10 private lessons {line}", "Nothing was charged."]


def test_version_changed_is_trailer_only() -> None:
    lines = stopped_lines("registration", _stored([_member()]), _live([_member(price=3500)]), ZONE, "Alex", "version_changed", 1797828000000)
    assert lines == [TRAILER]


def test_pack_kinds_line() -> None:
    old = {
        "totalCents": 8000,
        "detail": {
            "kind": "purchase",
            "name": "10 private lessons",
            "pkgPrice": 8000,
            "credits": 10,
            "kinds": ["private", "group"],
            "duration": 60,
            "validDays": 90,
        },
    }
    new = {"totalCents": 8000, "detail": {**old["detail"], "kinds": ["private"]}}
    assert stopped_lines("purchase", old, new, "UTC", "") == [
        "10 private lessons now count for private lessons, not private and group lessons.",
        "Nothing was charged.",
    ]


def test_pack_several_changes_one_sentence_each() -> None:
    old = {
        "totalCents": 8000,
        "detail": {"kind": "purchase", "name": "10 private lessons", "pkgPrice": 8000, "credits": 10, "kinds": ["group"], "duration": 60, "validDays": 180},
    }
    new = {"totalCents": 8500, "detail": {**old["detail"], "pkgPrice": 8500, "kinds": ["private"], "validDays": 90}}
    assert stopped_lines("purchase", old, new, "UTC", "") == [
        "10 private lessons now cost $85, not $80.",
        "10 private lessons are now valid for 3 months, not 6.",
        "10 private lessons now count for private lessons, not group lessons.",
        "Nothing was charged.",
    ]
