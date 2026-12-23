from typing import Any, Literal

MUTE_INTERVALS: Any = {"1h": "1 hour", "8h": "8 hours", "1w": "7 days"}


def plain_send_pushes(tier: Literal["all", "mentions", "updates", "mute"], mentioned: bool) -> bool:
    return tier == "all" or (tier == "mentions" and mentioned)
