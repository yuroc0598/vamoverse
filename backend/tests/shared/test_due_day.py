from datetime import UTC, datetime

import pytest

from app.shared.due_day import due_day

LA = "America/Los_Angeles"
DEADLINE = datetime(2027, 1, 5, 2, 0, tzinfo=UTC)
AT_THE_COURT = datetime(2027, 1, 7, 2, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    "owed_since,cash_on,due",
    [
        (datetime(2027, 1, 2, 12, 0, tzinfo=UTC), None, DEADLINE),
        (DEADLINE, None, DEADLINE),
        (datetime(2027, 1, 5, 2, 1, tzinfo=UTC), None, datetime(2027, 1, 5, 7, 59, 59, tzinfo=UTC)),
        (datetime(2027, 1, 5, 8, 0, tzinfo=UTC), None, datetime(2027, 1, 6, 7, 59, 59, tzinfo=UTC)),
        (datetime(2027, 1, 5, 23, 0, tzinfo=UTC), AT_THE_COURT, AT_THE_COURT),
        (datetime(2027, 1, 2, 12, 0, tzinfo=UTC), AT_THE_COURT, DEADLINE),
    ],
    ids=["booked in time", "booked at the last moment", "booked later that day", "booked the next day", "cash comes to the court", "cash booked in time"],
)
def test_nobody_is_late_on_the_day_the_booking_was_made(owed_since: datetime, cash_on: datetime | None, due: datetime) -> None:
    assert due_day(DEADLINE, owed_since, LA, cash_on) == due
