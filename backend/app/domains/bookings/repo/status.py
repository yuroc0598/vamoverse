from __future__ import annotations

SEAT_STATUSES = (
    "held",
    "invited",
    "confirmed",
    "offered",
    "attended",
    "no_show",
)

ASKED_STATUSES = ("held", "confirmed", "offered")

OPEN_STATUSES = (
    "held",
    "invited",
    "requested",
    "confirmed",
    "waitlisted",
    "offered",
)

FEE_BILL_STATUSES = (
    "late_cancelled",
    "no_show",
)

PAY_LATER_STATUSES = ("attended", *FEE_BILL_STATUSES)


def sql_list(statuses: tuple[str, ...]) -> str:
    return "(" + ",".join(f"'{s}'" for s in statuses) + ")"


SEAT_SQL = sql_list(SEAT_STATUSES)

OPEN_SQL = sql_list(OPEN_STATUSES)

UNSETTLED_SQL = f"s.status = 'scheduled' AND b.status IN {OPEN_SQL}"
