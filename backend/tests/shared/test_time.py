from __future__ import annotations

from datetime import UTC, datetime

import app.shared.time
from tests.shared._codec import run_table


def _format_date_time(instant, time_zone, **options):
    return app.shared.time.format_date_time(instant, time_zone, options)


_RECORDED = datetime(2026, 12, 23, 2, tzinfo=UTC)


def _days_from_today(days, time_zone):
    return app.shared.time.days_from_today(days, time_zone, _RECORDED)


CALLS = {
    "zonedParts": app.shared.time.zoned_parts,
    "gmtOffsetText": app.shared.time.gmt_offset_text,
    "ambiguousOffsetText": app.shared.time.ambiguous_offset_text,
    "zonedToUtc": app.shared.time.zoned_to_utc,
    "laterDate": app.shared.time.later_date,
    "addDays": app.shared.time.add_days,
    "weekdayOf": app.shared.time.weekday_of,
    "nowMinutesIn": app.shared.time.now_minutes_in,
    "todayIn": app.shared.time.today_in,
    "daysFromToday": _days_from_today,
    "addMinutesToTime": app.shared.time.add_minutes_to_time,
    "formatDateTime": _format_date_time,
    "formatTime": app.shared.time.format_time,
    "formatDayHeading": app.shared.time.format_day_heading,
    "formatSessionRange": app.shared.time.format_session_range,
    "formatOccurrence": app.shared.time.format_occurrence,
    "isValidTimeZone": app.shared.time.is_valid_time_zone,
    "timeZoneText": app.shared.time.time_zone_text,
    "defaultCampWeek": app.shared.time.default_camp_week,
    "datesList": app.shared.time.dates_list,
    "chatTime": app.shared.time.chat_time,
}


def test_time_vectors():
    run_table(CALLS, "time")
