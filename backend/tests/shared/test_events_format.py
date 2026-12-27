from __future__ import annotations

import app.shared.events_format
from tests.shared._codec import run_table

CALLS = {
    "hostStatusOf": app.shared.events_format.host_status_of,
    "hostHasPerms": app.shared.events_format.host_has_perms,
    "eventDateRange": app.shared.events_format.event_date_range,
    "eventDaysLabel": app.shared.events_format.event_days_label,
    "optionDaysText": app.shared.events_format.option_days_text,
    "optionSeatsText": app.shared.events_format.option_seats_text,
    "refundRuleLabel": app.shared.events_format.refund_rule_label,
    "ageRangeLabel": app.shared.events_format.age_range_label,
    "priceFromLabel": app.shared.events_format.price_from_label,
    "shortDate": app.shared.events_format.short_date,
}


def test_events_format_vectors():
    run_table(CALLS, "events_format")
