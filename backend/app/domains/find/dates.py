import re

DAY = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
MONTH_DAYS = (0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334)

FIND_MAX_RANGE_DAYS = 90


def day_ordinal(value: object) -> int | None:
    if not isinstance(value, str):
        return None
    match = DAY.match(value)
    if not match:
        return None
    year, month, day = int(match.group(1)), int(match.group(2)), int(match.group(3))
    if not 1 <= month <= 12 or not 1 <= day <= 31:
        return None
    leap = year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
    return year * 365 + year // 4 - year // 100 + year // 400 + MONTH_DAYS[month - 1] + (1 if leap and month > 2 else 0) + day
