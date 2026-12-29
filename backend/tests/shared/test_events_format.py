from __future__ import annotations

import app.shared.events_format
from tests.shared._codec import run_table

CALLS = {
    "eventDateRange": app.shared.events_format.event_date_range,
    "eventDaysLabel": app.shared.events_format.event_days_label,
    "optionDaysText": app.shared.events_format.option_days_text,
    "optionSeatsText": app.shared.events_format.option_seats_text,
    "refundRuleLabel": app.shared.events_format.refund_rule_label,
    "shortDate": app.shared.events_format.short_date,
}


def test_events_format_vectors():
    run_table(CALLS, "events_format")
