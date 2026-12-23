from __future__ import annotations

import app.shared.activity
from tests.shared._codec import run_table


def _clean_props(raw, **kwargs):
    fixed = dict(kwargs)
    if "trustedKeys" in fixed:
        fixed["trusted_keys"] = fixed.pop("trustedKeys")
    return app.shared.activity.clean_props(raw, **fixed)


CALLS = {
    "isUuid": app.shared.activity.is_uuid,
    "isEventName": app.shared.activity.is_event_name,
    "isScreenName": app.shared.activity.is_screen_name,
    "isId": app.shared.activity.is_id,
    "cleanProps": _clean_props,
    "screenOf": app.shared.activity.screen_of,
}


def test_activity_vectors():
    run_table(CALLS, "activity")
