from __future__ import annotations

import base64
import json
from datetime import datetime

from app.core import clock


def time_ref(session_id: str, starts_at: datetime) -> str:
    return base64.urlsafe_b64encode(json.dumps({"s": session_id, "t": clock.ms(starts_at)}).encode()).decode()


def free_ref(starts_at: datetime, ends_at: datetime) -> str:
    return base64.urlsafe_b64encode(json.dumps({"t": clock.ms(starts_at), "e": clock.ms(ends_at)}).encode()).decode()
