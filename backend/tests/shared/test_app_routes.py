from __future__ import annotations

import app.shared.app_routes
from tests.shared._codec import run_table

CALLS = {
    "matchAppRoute": app.shared.app_routes.match_app_route,
}


def test_app_routes_vectors():
    run_table(CALLS, "app_routes")
