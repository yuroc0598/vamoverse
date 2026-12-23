from __future__ import annotations

from app.domains.events.service import day_plan, views
from app.domains.events.service.view_calc import draw_link_label
from tests.shared._codec import run_table

CALLS = {
    "composeDayPlan": day_plan.compose_day_plan,
    "drawLinkLabel": draw_link_label,
    "limitsFor": views.limits_for,
    "permissionsFor": views.permissions_for,
    "signupState": views.signup_state,
}


def test_events_pure_vectors():
    run_table(CALLS, "events_pure")
