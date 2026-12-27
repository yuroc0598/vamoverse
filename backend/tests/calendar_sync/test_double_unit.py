from __future__ import annotations

import base64
import hashlib
import sys
import time
from pathlib import Path
from typing import Any

DOUBLE_DIR = str(Path(__file__).resolve().parents[3] / "scripts" / "calendar-double")


def modules() -> tuple[Any, Any, Any]:
    if DOUBLE_DIR not in sys.path:
        sys.path.insert(0, DOUBLE_DIR)
    import google
    import outlook
    from store import World

    return World, google, outlook


def challenge_for(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode()).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def test_google_code_is_single_use_and_checked() -> None:
    World, google, _ = modules()
    world = World()
    code = world.issue_code("google", ["s1", "s2"], "http://a/cb", challenge_for("v" * 43), "S256")
    status, _ = google.token(world, {"grant_type": "authorization_code", "code": code, "redirect_uri": "http://a/cb", "code_verifier": "wrong"})
    assert status == 400
    status, body = google.token(world, {"grant_type": "authorization_code", "code": code, "redirect_uri": "http://a/cb", "code_verifier": "v" * 43})
    assert status == 200 and body["refresh_token"].startswith("1//") and body["scope"] == "s1 s2"
    status, body = google.token(world, {"grant_type": "authorization_code", "code": code, "redirect_uri": "http://a/cb", "code_verifier": "v" * 43})
    assert status == 400 and body["error"] == "invalid_grant"


def test_google_code_expires() -> None:
    World, google, _ = modules()
    world = World()
    code = world.issue_code("google", ["s1"], "http://a/cb", "", "S256")
    world.providers["google"]["codes"][code]["expires"] = time.time() - 1
    status, body = google.token(world, {"grant_type": "authorization_code", "code": code, "redirect_uri": "http://a/cb"})
    assert status == 400 and body["error"] == "invalid_grant"


def test_google_events_reject_duplicates_and_readonly() -> None:
    World, google, _ = modules()
    world = World()
    access, _ = world.mint_tokens("google", ["s1"])
    headers = {"authorization": f"Bearer {access}"}
    status, _ = google.api(world, "POST", ["calendars", "tennis-g1", "events"], {}, {"id": "a1", "summary": "One"}, headers)
    assert status == 200
    status, body = google.api(world, "POST", ["calendars", "tennis-g1", "events"], {}, {"id": "a1", "summary": "Two"}, headers)
    assert status == 409 and body["error"]["errors"][0]["reason"] == "duplicate"
    status, _ = google.api(world, "POST", ["calendars", "holidays-g1", "events"], {}, {"summary": "No"}, headers)
    assert status == 403
    status, _ = google.api(world, "DELETE", ["calendars", "tennis-g1", "events", "a1"], {}, {}, headers)
    assert status == 204
    status, _ = google.api(world, "GET", ["calendars", "tennis-g1", "events", "a1"], {}, {}, headers)
    assert status == 404


def test_google_rejects_bad_tokens() -> None:
    World, google, _ = modules()
    world = World()
    status, body = google.api(world, "GET", ["users", "me", "calendarList"], {}, {}, {"authorization": "Bearer nope"})
    assert status == 401 and body["error"]["errors"][0]["reason"] == "unauthorized"


def test_google_refresh_survives_until_revoked() -> None:
    World, google, _ = modules()
    world = World()
    _, refresh = world.mint_tokens("google", ["s1"])
    status, _ = google.token(world, {"grant_type": "refresh_token", "refresh_token": refresh})
    assert status == 200
    world.revoke_all("google")
    status, body = google.token(world, {"grant_type": "refresh_token", "refresh_token": refresh})
    assert status == 400 and body["error"] == "invalid_grant"


def test_outlook_events_keep_transaction_id() -> None:
    World, _, outlook = modules()
    world = World()
    access, _ = world.mint_tokens("outlook", ["s1"])
    headers = {"authorization": f"Bearer {access}"}
    body = {"subject": "Class", "transactionId": "booking-9"}
    status, made = outlook.api(world, "POST", ["me", "calendars", "cal-tennis", "events"], {}, body, headers)
    assert status == 201 and made["id"].startswith("EVT-")
    status, seen = outlook.api(world, "GET", ["me", "events", made["id"]], {}, {}, headers)
    assert status == 200 and seen["transactionId"] == "booking-9"
    status, _ = outlook.api(world, "DELETE", ["me", "events", made["id"]], {}, {}, headers)
    assert status == 204
    status, body = outlook.api(world, "GET", ["me", "events", made["id"]], {}, {}, headers)
    assert status == 404 and body["error"]["code"] == "ErrorItemNotFound"


def test_outlook_calendar_gone_and_readonly() -> None:
    World, _, outlook = modules()
    world = World()
    access, _ = world.mint_tokens("outlook", ["s1"])
    headers = {"authorization": f"Bearer {access}"}
    world.remove_calendar("outlook", "cal-tennis")
    status, body = outlook.api(world, "GET", ["me", "calendars", "cal-tennis"], {}, {}, headers)
    assert status == 404 and body["error"]["code"] == "ErrorItemNotFound"
    status, _ = outlook.api(world, "POST", ["me", "calendars", "cal-holidays", "events"], {}, {"subject": "No"}, headers)
    assert status == 403


def test_fail_rules_match_and_run_out() -> None:
    World, _, _ = modules()
    world = World()
    world.add_rule("google", "GET", "/google/calendar", 2, 429, 7, 0)
    assert world.match_rule("google", "GET", "/google/calendar/v3/x") is not None
    assert world.match_rule("google", "POST", "/google/calendar/v3/x") is None
    assert world.match_rule("google", "GET", "/google/calendar/v3/x") is not None
    assert world.match_rule("google", "GET", "/google/calendar/v3/x") is None
    world.add_rule("*", "*", "/", 1, 500, 0, 0)
    assert world.match_rule("outlook", "DELETE", "/anything") is not None
    assert world.match_rule("outlook", "DELETE", "/anything") is None


def test_consent_shows_each_asked_permission() -> None:
    if DOUBLE_DIR not in sys.path:
        sys.path.insert(0, DOUBLE_DIR)
    import pages

    page = pages.consent("google", "Sign in with Google", {"state": "s"}, ["Calendars.ReadWrite", "custom-scope"])
    assert "Add and change events" in page and "custom-scope" in page and "Not now" in page
