from typing import Any

from fastapi import FastAPI

DESCRIPTION = """
The server behind the Vamoverse iPhone app and website. Families book tennis lessons, camps and tournaments; coaches run their business.

**Signing in.** With a phone code or a password. The app sends its session token as `Authorization: Bearer ...`, the website sends its cookie.
A link from a message also works without signing in: its secret part goes into `X-Link-Token`.

**Doing something once.** Calls that make or change something take an `Idempotency-Key` of at least 8 characters, a new one for every wish.
The same key again gives the first answer and does nothing twice. While the first call is still running the answer is 409 with the reason `still_running`.

**Lists.** Every list comes as `items`. A list that can grow also has `nextCursor`: send it back as `cursor` for the next page, null is the end.

**Values.** Money is in cents. Points in time are ISO 8601 in UTC, days are `YYYY-MM-DD`, times of the day are `HH:MM`.
PATCH keeps what is left out, null clears it.

**Errors.** `{"error": {"code": ..., "message": ..., "details": ...}}`. The message can be shown to people, `details.reason` is for programs,
`details.fields` says which fields are wrong. 401 is not signed in, 403 not allowed, 404 not there or not for you, 409 not possible now,
422 wrong input, 429 too often (wait for `Retry-After` seconds).
"""

TAGS = [
    {"name": "auth", "description": "Sign in with a phone code or password, and manage your sessions."},
    {"name": "me", "description": "Your account, profile, and settings."},
    {"name": "players", "description": "The people you book for: yourself, your juniors, and your students."},
    {"name": "find", "description": "Search coaches and teams by name, level, and place."},
    {"name": "people", "description": "Coach and player pages, and search by name or phone."},
    {"name": "bookings", "description": "Book lessons, change or cancel them, and pay for them."},
    {"name": "sessions", "description": "Lesson times, rosters, and attendance."},
    {"name": "availability", "description": "A coach's open hours."},
    {"name": "open-times", "description": "Bookable open lessons, booked together with the lesson."},
    {"name": "quotes", "description": "Price quotes for lessons, camps, and packages before you book."},
    {"name": "orders", "description": "One payment for several players at once."},
    {"name": "checkout", "description": "Card checkout links, and letting a held spot go."},
    {"name": "packages", "description": "Lesson packages to buy and spend."},
    {"name": "credits", "description": "Prepaid lesson credits with each coach."},
    {"name": "calendar", "description": "Your agenda, the month view, and calendar feeds."},
    {"name": "todo", "description": "Your to-do list across everything you do."},
    {"name": "schedule", "description": "The coach schedule: sessions to teach and public availability."},
    {"name": "events", "description": "Camps and tournaments: hosting, sign-ups, draws, and results."},
    {"name": "registrations", "description": "Camp and tournament sign-ups and their payments."},
    {"name": "invites", "description": "Your invite link and the people you invited."},
    {"name": "host", "description": "Who signed up for your camp: roster, payments, and attendance."},
    {"name": "coach", "description": "Everything a coach runs: bookings, sessions, courts, setup, and payouts."},
    {"name": "clients", "description": "Your students, their guardians, and your own coaches."},
    {"name": "groups", "description": "Training groups you made."},
    {"name": "progress", "description": "Skills, levels, and lesson notes."},
    {"name": "money", "description": "Your money: earnings, payouts, reminders, and the ledger."},
    {"name": "payments", "description": "Card payments, receipts, and refunds."},
    {"name": "notifications", "description": "Your notifications and marking them read."},
    {"name": "threads", "description": "Chats: members, details, pins, announcements, and settings."},
    {"name": "photos", "description": "Profile and player photos."},
    {"name": "qr", "description": "Your shareable QR code."},
    {"name": "devices", "description": "Your devices for push notifications."},
    {"name": "connection-requests", "description": "Requests to connect with coaches and players."},
    {"name": "support", "description": "Messages to Vamoverse support."},
    {"name": "admin", "description": "Internal administration."},
    {"name": "assistant", "description": "The AI helper: questions, actions, and conversation."},
    {"name": "agents", "description": "External AI apps connected to your account."},
    {"name": "app", "description": "App information and capabilities."},
]

NOT_SCHEMA = ("example", "examples", "default")


def _without_titles(node: Any) -> Any:
    if isinstance(node, dict):
        kept = {key: value for key, value in node.items() if key != "title" or not isinstance(value, str)}
        return {key: value if key in NOT_SCHEMA else _without_titles(value) for key, value in kept.items()}
    return [_without_titles(value) for value in node] if isinstance(node, list) else node


def describe(app: FastAPI) -> None:
    generate = app.openapi

    def openapi() -> dict[str, Any]:
        if app.openapi_schema is None:
            made = generate()
            app.openapi_schema = {**made, "paths": _without_titles(made["paths"]), "components": _without_titles(made["components"])}
        return app.openapi_schema

    app.openapi = openapi
