from __future__ import annotations

import app.shared.navigation
from tests.shared._codec import run_table

CALLS = {
    "safeNext": app.shared.navigation.safe_next,
    "withPlayers": app.shared.navigation.with_players,
}


def test_navigation_vectors():
    run_table(CALLS, "navigation")
