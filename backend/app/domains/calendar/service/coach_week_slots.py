from __future__ import annotations

import math


def daily_slots(start_time: str, duration_minutes: int, slots_per_day: int) -> int:
    h, m = (int(v) for v in start_time.split(":")[:2])
    return max(1, min(slots_per_day, math.ceil((1440 - (h * 60 + m)) / duration_minutes)))
